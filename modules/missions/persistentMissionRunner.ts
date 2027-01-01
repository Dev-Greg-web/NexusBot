import { getDatabase } from '../../shared/database/db/connection.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { buildMissionFinalReport, saveMissionReportToVault } from './persistentMissionAuditor.ts';
import { runCheckScript, type CheckScriptConfig } from './checkScriptRunner.ts';
import {
  defaultMissionExecutor,
  type MissionStepExecutionContext,
  type MissionTickExecutor,
  type MissionTickOutput,
} from './persistentMissionExecutor.ts';
import {
  buildInitialMissionPlan,
  buildRetryContextForStep,
  planMissionWithLlm,
  recordStepFailure,
  recordStepSuccess,
  selectNextPendingStep,
} from './persistentMissionPlanner.ts';
import {
  detectIrreversibleExternalAction,
  PersistentMissionRepo,
  redactMissionText,
  type MissionCheckpoint,
  type MissionHistoryEntry,
  type PersistentMissionRecord,
} from './persistentMissionRepo.ts';

export {
  buildMissionFinalReport,
  type MissionStepExecutionContext,
  type MissionTickExecutor,
  type MissionTickOutput,
};

let killHookBound = false;
const activeMissionIds = new Set<string>();
export const isMissionRunning = (missionId: string): boolean => activeMissionIds.has(missionId);

export function bindPersistentMissionKillSwitch(): void {
  if (killHookBound) return;
  killHookBound = true;
  killSwitch.registerKillHook((reason) => {
    try {
      new PersistentMissionRepo(getDatabase()).pauseAllActive(reason || 'Emergency Stop');
    } catch { /* ignore if DB closed */ }
  });
}

export interface PersistentTickResult {
  checked: number;
  executed: number;
  completed: number;
  awaitingApproval: number;
  pausedByKillSwitch: number;
}

async function finalizeMission(
  repo: PersistentMissionRepo,
  mission: PersistentMissionRecord,
  reason: string,
  nowIso: string,
): Promise<PersistentMissionRecord> {
  const report = buildMissionFinalReport({ ...mission, updatedAt: nowIso }, reason);
  const reportAssetId = await saveMissionReportToVault(mission, report);
  return (
    repo.update(mission.id, {
      status: 'completed',
      finalReport: report,
      reportAssetId: reportAssetId ?? mission.reportAssetId,
      checkpoint: { ...mission.checkpoint, pendingReason: undefined, pendingStepId: undefined },
      updatedAt: nowIso,
    }) ?? mission
  );
}

async function executeSingleMission(
  repo: PersistentMissionRepo,
  mission: PersistentMissionRecord,
  now: Date,
  executor: MissionTickExecutor,
  res: PersistentTickResult,
): Promise<PersistentMissionRecord> {
  const nowIso = now.toISOString();
  const ended = now.getTime() >= Date.parse(mission.endsAt);
  const overIter = mission.iterationCount >= mission.maxIterations;
  const overBudget = mission.tokensUsed >= mission.tokenBudget;
  if (ended || overIter || overBudget) {
    const reason = ended ? 'osiągnięto czas końcowy' : overIter ? 'osiągnięto limit iteracji' : 'wyczerpano budżet tokenów';
    res.completed += 1;
    return finalizeMission(repo, mission, reason, nowIso);
  }

  let cp: MissionCheckpoint = { ...mission.checkpoint };
  const checkScript = cp.checkScript as CheckScriptConfig | undefined;
  if (checkScript && checkScript.mode !== 'disabled') {
    const cs = await runCheckScript(checkScript, typeof cp.lastCheckHash === 'string' ? cp.lastCheckHash : null);
    if (cs.hash) cp.lastCheckHash = cs.hash;
    if (!cs.wakeAgent) {
      const nextRunAt = new Date(now.getTime() + Math.max(1, mission.intervalMinutes || 5) * 60_000).toISOString();
      const history: MissionHistoryEntry[] = [...(cp.history ?? []).slice(-29), { iteration: mission.iterationCount, at: nowIso, summary: `skipped_by_check_script: ${cs.reason}` }];
      return repo.update(mission.id, { checkpoint: { ...cp, history }, lastRunAt: nowIso, nextRunAt, updatedAt: nowIso }) ?? mission;
    }
  }
  let planTokens = 0;
  if (!cp.plan || cp.plan.length === 0) {
    if (executor === defaultMissionExecutor && mission.executionMode !== 'monitor') {
      const planned = await planMissionWithLlm(mission);
      cp.plan = planned.plan;
      planTokens = planned.tokensUsed;
      if (planned.provider) cp.lastProvider = planned.provider;
      if (planned.modelId) cp.lastModelId = planned.modelId;
    } else {
      cp.plan = buildInitialMissionPlan(mission);
    }
  }

  const isMonitor = mission.executionMode === 'monitor';
  const step = isMonitor ? cp.plan[0] : selectNextPendingStep(cp.plan);
  if (!isMonitor && !step) {
    res.completed += 1;
    return finalizeMission(repo, { ...mission, checkpoint: cp }, 'wszystkie kroki planu zostały przetworzone', nowIso);
  }

  const goalRisk = detectIrreversibleExternalAction(mission.goalPrompt);
  const stepRisk = step ? detectIrreversibleExternalAction(step.title) : { risky: false };
  const approvedStep = Boolean(step && cp.approvedStepIds?.includes(step.id));
  const needsIrreversibleGate = (goalRisk.risky || stepRisk.risky) && !cp.approvedAction && !approvedStep;
  const needsSupervisedGate = mission.executionMode === 'supervised' && step && !cp.approvedAction && !approvedStep;

  if (needsIrreversibleGate || needsSupervisedGate) {
    const reason = needsIrreversibleGate
      ? (stepRisk.reason || goalRisk.reason || 'Nieodwracalna akcja zewnętrzna wymaga ręcznej zgody.')
      : `Tryb nadzorowany: zatwierdź krok „${step!.title}”, aby kontynuować.`;
    if (step) {
      cp.plan = cp.plan.map((s) => (s.id === step.id ? { ...s, status: 'awaiting_approval' } : s));
      cp.pendingStepId = step.id;
    }
    cp.pendingReason = reason;
    res.awaitingApproval += 1;
    return repo.update(mission.id, { status: 'awaiting_approval', checkpoint: cp, updatedAt: nowIso }) ?? mission;
  }

  const activeStep = step ?? undefined;
  const retryContext = activeStep ? buildRetryContextForStep({ ...mission, checkpoint: cp }, activeStep) : '';
  const attempt = (activeStep?.attempts ?? 0) + 1;
  let out: MissionTickOutput;
  try {
    out = await executor({ ...mission, checkpoint: cp }, now, { step: activeStep, retryContext, attempt });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    out = { ok: false, error: msg, summary: `Błąd wykonania kroku: ${redactMissionText(msg)}`, tokensUsed: 50 };
  }

  if (out.requiresApproval && !cp.approvedAction && !approvedStep) {
    if (activeStep) {
      cp.plan = cp.plan.map((s) => (s.id === activeStep.id ? { ...s, status: 'awaiting_approval' } : s));
      cp.pendingStepId = activeStep.id;
    }
    cp.pendingReason = redactMissionText(out.approvalReason || out.summary);
    res.awaitingApproval += 1;
    return repo.update(mission.id, { status: 'awaiting_approval', checkpoint: cp, updatedAt: nowIso }) ?? mission;
  }

  const nextIter = mission.iterationCount + 1;
  const nextTokens = mission.tokensUsed + planTokens + Math.max(0, Math.round(out.tokensUsed ?? 0));
  const safeSummary = redactMissionText(out.summary);
  const failed = out.ok === false || Boolean(out.error);
  if (out.provider) cp.lastProvider = out.provider;
  if (out.modelId) cp.lastModelId = out.modelId;

  if (failed && !isMonitor && activeStep) {
    const recorded = recordStepFailure(cp, activeStep.id, out.error || out.summary, nowIso);
    cp = recorded.checkpoint;
    const entry: MissionHistoryEntry = {
      iteration: nextIter, at: nowIso, stepId: activeStep.id,
      ...(out.provider ? { provider: out.provider } : {}),
      ...(out.modelId ? { modelId: out.modelId } : {}),
      summary: recorded.stepBlocked
        ? `ZABLOKOWANO po 3 próbach: ${recorded.stepTitle}`
        : `Próba #${attempt} nieudana: ${redactMissionText(out.error || out.summary)}`,
    };
    cp.history = [...(cp.history ?? []), entry].slice(-50);
  } else if (isMonitor && !failed && out.contentHash && out.contentHash === cp.lastContentHash) {
    cp.noChangeStreak = (cp.noChangeStreak ?? 0) + 1;
  } else {
    cp.noChangeStreak = 0;
    if (out.contentHash) cp.lastContentHash = out.contentHash;
    if (!isMonitor && activeStep && !failed) {
      const recorded = recordStepSuccess(cp, activeStep.id, out.evidence || out.summary, nowIso);
      cp = recorded.checkpoint;
      if (out.content && out.content.trim()) {
        cp.stepOutputs = {
          ...(cp.stepOutputs ?? {}),
          [activeStep.id]: {
            title: activeStep.title,
            content: redactMissionText(out.content.trim()),
            provider: out.provider,
            modelId: out.modelId,
            tokensUsed: out.tokensUsed,
            at: nowIso,
          },
        };
      }
    }
    if (out.layer1Evidence) cp.layer1Summary = redactMissionText(out.layer1Evidence);
    if (out.layer2Evidence) cp.layer2Summary = redactMissionText(out.layer2Evidence);
    const entry: MissionHistoryEntry = {
      iteration: nextIter, at: nowIso, summary: safeSummary,
      ...(activeStep ? { stepId: activeStep.id } : {}),
      ...(out.provider ? { provider: out.provider } : {}),
      ...(out.modelId ? { modelId: out.modelId } : {}),
      ...(out.value ? { value: redactMissionText(out.value) } : {}),
    };
    cp.history = [...(cp.history ?? []), entry].slice(-50);
    cp.lastValue = out.value ? redactMissionText(out.value) : cp.lastValue;
    cp.bestFinding = out.value ? redactMissionText(out.value) : safeSummary;
  }

  cp.pendingReason = undefined;
  cp.pendingStepId = undefined;

  const isContinuous = mission.executionMode === 'autonomous' && mission.intervalMinutes === 0;
  const nextRunAt = isContinuous ? nowIso : new Date(now.getTime() + mission.intervalMinutes * 60_000).toISOString();
  const allStepsHandled = !isMonitor && !selectNextPendingStep(cp.plan ?? []);
  const doneAfter =
    allStepsHandled || nextIter >= mission.maxIterations || nextTokens >= mission.tokenBudget || Date.parse(nextRunAt) > Date.parse(mission.endsAt);

  const updated = repo.update(mission.id, {
    iterationCount: nextIter,
    tokensUsed: nextTokens,
    checkpoint: cp,
    lastRunAt: nowIso,
    nextRunAt,
    status: doneAfter ? 'completed' : 'running',
    updatedAt: nowIso,
  });
  res.executed += 1;

  let resultMission = updated ?? mission;
  if (doneAfter && updated) {
    const reason = allStepsHandled
      ? 'wszystkie kroki planu zostały przetworzone'
      : nextIter >= mission.maxIterations
        ? 'osiągnięto limit iteracji'
        : nextTokens >= mission.tokenBudget
          ? 'wyczerpano budżet tokenów'
          : 'zakończono ostatnie sprawdzenie przed czasem końcowym';
    resultMission = await finalizeMission(repo, updated, reason, nowIso);
    res.completed += 1;
  }

  try {
    emitTaskEvent({
      type: 'agent.working', agentId: mission.agentId, runId: mission.id,
      state: doneAfter ? 'COMPLETED' : 'WORKING', step: safeSummary.slice(0, 180),
    });
  } catch { /* ignore */ }

  return resultMission;
}

export async function runMissionSingleTick(
  missionId: string,
  now: Date = new Date(),
  executor: MissionTickExecutor = defaultMissionExecutor,
): Promise<PersistentMissionRecord | null> {
  bindPersistentMissionKillSwitch();
  const repo = new PersistentMissionRepo(getDatabase());
  if (killSwitch.isStopped()) {
    repo.pauseAllActive('Emergency Stop');
    return repo.getById(missionId);
  }
  const mission = repo.getById(missionId);
  if (!mission) return null;
  if (mission.status === 'completed' || mission.status === 'cancelled') return mission;
  if (activeMissionIds.has(missionId)) return mission;
  activeMissionIds.add(missionId);
  try {
    const res: PersistentTickResult = { checked: 1, executed: 0, completed: 0, awaitingApproval: 0, pausedByKillSwitch: 0 };
    return await executeSingleMission(repo, mission, now, executor, res);
  } finally { activeMissionIds.delete(missionId); }
}

export async function tickPersistentMissions(
  now: Date = new Date(),
  executor: MissionTickExecutor = defaultMissionExecutor,
): Promise<PersistentTickResult> {
  bindPersistentMissionKillSwitch();
  const repo = new PersistentMissionRepo(getDatabase());
  if (killSwitch.isStopped()) {
    return { checked: 0, executed: 0, completed: 0, awaitingApproval: 0, pausedByKillSwitch: repo.pauseAllActive('Emergency Stop') };
  }
  const due = repo.listDue(now.toISOString());
  const res: PersistentTickResult = { checked: due.length, executed: 0, completed: 0, awaitingApproval: 0, pausedByKillSwitch: 0 };
  for (const mission of due) {
    if (killSwitch.isStopped()) { res.pausedByKillSwitch += repo.pauseAllActive('Emergency Stop'); break; }
    if (activeMissionIds.has(mission.id)) continue;
    activeMissionIds.add(mission.id);
    try { await executeSingleMission(repo, mission, now, executor, res); }
    finally { activeMissionIds.delete(mission.id); }
  }
  return res;
}
