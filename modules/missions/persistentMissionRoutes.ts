import type { IncomingMessage, ServerResponse } from 'node:http';
import { getPgRepos, isCloudPostgresActive } from '../../shared/database/cloud/cloudDatabase.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../shared/config/runtimeMode.ts';
import { EMERGENCY_STOP_MESSAGE_PL, killSwitch } from '../../shared/security/killSwitch.ts';
import { computerUseService } from '../computer-use/computerUseService.ts';
import { buildMissionFinalReport, saveMissionReportToVault } from './persistentMissionAuditor.ts';
import { normalizeExecutionMode, PersistentMissionRepo, type PersistentMissionRecord } from './persistentMissionRepo.ts';
import { runMissionSingleTick } from './persistentMissionRunner.ts';
import { runCheckScript, type CheckScriptConfig } from './checkScriptRunner.ts';

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

const activeContinuousDrivers = new Set<string>();

function triggerContinuousMissionDriver(missionId: string): void {
  if (activeContinuousDrivers.has(missionId)) return;
  activeContinuousDrivers.add(missionId);

  const stepLoop = async () => {
    try {
      for (let i = 0; i < 40; i++) {
        if (killSwitch.isStopped()) break;
        const m = await runMissionSingleTick(missionId);
        if (!m || m.status !== 'running' || m.executionMode !== 'autonomous' || m.intervalMinutes !== 0) {
          break;
        }
        await new Promise((r) => setTimeout(r, 2_500));
      }
    } catch {
      /* ignore transient driver errors */
    } finally {
      activeContinuousDrivers.delete(missionId);
    }
  };

  setTimeout(() => { void stepLoop(); }, 250);
}

function buildApprovedPatch(m: PersistentMissionRecord) {
  const approvedStepIds = new Set(m.checkpoint.approvedStepIds ?? []);
  if (m.checkpoint.pendingStepId) approvedStepIds.add(m.checkpoint.pendingStepId);
  const plan = m.checkpoint.plan?.map((s) =>
    s.status === 'awaiting_approval' ? { ...s, status: 'pending' as const } : s,
  );
  return {
    status: 'running' as const,
    nextRunAt: new Date().toISOString(),
    checkpoint: {
      ...m.checkpoint,
      ...(plan ? { plan } : {}),
      approvedAction: !m.checkpoint.pendingStepId || m.executionMode !== 'supervised' ? true : m.checkpoint.approvedAction,
      approvedStepIds: Array.from(approvedStepIds),
      pendingReason: undefined,
      pendingStepId: undefined,
    },
  };
}

export async function handlePersistentMissionRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (!pathname.startsWith('/api/missions')) return false;
  const usePg = isCloudPostgresActive();

  if (method === 'GET' && pathname === '/api/missions') {
    const missions = usePg
      ? await getPgRepos().persistentMissions.list(50)
      : new PersistentMissionRepo(getDatabase()).list(50);
    sendJson(res, 200, { missions });
    return true;
  }

  if (method === 'POST' && pathname === '/api/missions/check-script/test') {
    const body = await readJsonBody(req);
    if (body.mode === 'local_command') {
      if (getRuntimeConfig().isCloud) {
        sendJson(res, 503, unavailableInCloudPayload('local_command', 'Lokalne komendy check-script są niedostępne w trybie chmurowym.'));
        return true;
      }
      if (killSwitch.isStopped()) {
        sendJson(res, 423, { wakeAgent: false, error: EMERGENCY_STOP_MESSAGE_PL, errorCode: 'EMERGENCY_STOP_ACTIVE' });
        return true;
      }
      if (computerUseService.getSettings().terminalEnabled !== true) {
        sendJson(res, 403, { wakeAgent: false, error: 'Uprawnienie terminala jest wyłączone w ustawieniach Computer Use.', errorCode: 'TERMINAL_DISABLED' });
        return true;
      }
    }
    const result = await runCheckScript(body as unknown as CheckScriptConfig, typeof body.prevHash === 'string' ? body.prevHash : null);
    sendJson(res, result.error === 'unavailable_in_cloud' ? 503 : 200, result);
    return true;
  }

  if (method === 'POST' && pathname === '/api/missions') {
    const body = await readJsonBody(req);
    const goalPrompt = typeof body.goalPrompt === 'string' ? body.goalPrompt.trim() : '';
    if (goalPrompt.length < 4) {
      sendJson(res, 400, { error: 'Cel misji musi mieć minimum 4 znaki.' });
      return true;
    }
    const executionMode = normalizeExecutionMode(body.executionMode);
    const rawInterval = typeof body.intervalMinutes === 'number'
      ? body.intervalMinutes
      : (executionMode === 'autonomous' ? 0 : 15);
    const input = {
      title: typeof body.title === 'string' ? body.title : undefined,
      goalPrompt,
      targetUrl: typeof body.targetUrl === 'string' ? body.targetUrl : undefined,
      agentId: typeof body.agentId === 'string' ? body.agentId : undefined,
      executionMode,
      workspaceBranch: typeof body.workspaceBranch === 'string' ? body.workspaceBranch : undefined,
      intervalMinutes: rawInterval,
      endsAt: typeof body.endsAt === 'string' ? body.endsAt : undefined,
      durationHours: typeof body.durationHours === 'number' ? body.durationHours : 4,
      durationMinutes: typeof body.durationMinutes === 'number' ? body.durationMinutes : undefined,
      maxIterations: typeof body.maxIterations === 'number' ? body.maxIterations : undefined,
      tokenBudget: typeof body.tokenBudget === 'number' ? body.tokenBudget : undefined,
      safeMode: body.safeMode !== false,
    };

    const rawCheckScript = body.checkScript && typeof body.checkScript === 'object' ? (body.checkScript as CheckScriptConfig) : undefined;
    const created = usePg
      ? await getPgRepos().persistentMissions.create(input)
      : new PersistentMissionRepo(getDatabase()).create(input);
    if (!usePg && rawCheckScript && rawCheckScript.mode && rawCheckScript.mode !== 'disabled') {
      new PersistentMissionRepo(getDatabase()).update(created.id, {
        checkpoint: { ...created.checkpoint, checkScript: rawCheckScript },
      });
    }

    if (!usePg) {
      if (created.executionMode === 'autonomous' && created.intervalMinutes === 0) {
        triggerContinuousMissionDriver(created.id);
      } else {
        void runMissionSingleTick(created.id).catch(() => {});
      }
    }
    sendJson(res, 201, { mission: created });
    return true;
  }

  const single = pathname.match(/^\/api\/missions\/([^/]+)$/);
  if (single) {
    const id = decodeURIComponent(single[1]);
    if (method === 'GET') {
      const m = usePg
        ? await getPgRepos().persistentMissions.getById(id)
        : new PersistentMissionRepo(getDatabase()).getById(id);
      if (!m) { sendJson(res, 404, { error: 'Mission not found.' }); return true; }
      sendJson(res, 200, { mission: m });
      return true;
    }
    if (method === 'DELETE') {
      const ok = usePg
        ? await getPgRepos().persistentMissions.delete(id)
        : new PersistentMissionRepo(getDatabase()).delete(id);
      sendJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'Mission not found.' });
      return true;
    }
  }

  const action = pathname.match(/^\/api\/missions\/([^/]+)\/(pause|resume|approve|run-now|complete|cancel)$/);
  if (method === 'POST' && action) {
    const id = decodeURIComponent(action[1]);
    const op = action[2];
    const m = usePg
      ? await getPgRepos().persistentMissions.getById(id)
      : new PersistentMissionRepo(getDatabase()).getById(id);
    if (!m) { sendJson(res, 404, { error: 'Mission not found.' }); return true; }

    if (op === 'pause') {
      const updated = usePg
        ? await getPgRepos().persistentMissions.update(id, { status: 'paused' })
        : new PersistentMissionRepo(getDatabase()).update(id, { status: 'paused' });
      sendJson(res, 200, { mission: updated });
    } else if (op === 'resume') {
      const patch = { status: 'running' as const, nextRunAt: new Date().toISOString() };
      const updated = usePg
        ? await getPgRepos().persistentMissions.update(id, patch)
        : new PersistentMissionRepo(getDatabase()).update(id, patch);
      if (!usePg && updated) {
        if (updated.executionMode === 'autonomous' && updated.intervalMinutes === 0) {
          triggerContinuousMissionDriver(id);
        } else {
          void runMissionSingleTick(id).catch(() => {});
        }
      }
      sendJson(res, 200, { mission: updated });
    } else if (op === 'approve') {
      const patch = buildApprovedPatch(m);
      const updated = usePg
        ? await getPgRepos().persistentMissions.update(id, patch)
        : new PersistentMissionRepo(getDatabase()).update(id, patch);
      if (!usePg && updated) {
        if (updated.executionMode === 'autonomous' && updated.intervalMinutes === 0) {
          triggerContinuousMissionDriver(id);
        } else {
          void runMissionSingleTick(id).catch(() => {});
        }
      }
      sendJson(res, 200, { mission: updated });
    } else if (op === 'run-now') {
      if (usePg) {
        sendJson(res, 200, { mission: m });
      } else {
        const updated = await runMissionSingleTick(id);
        sendJson(res, 200, { mission: updated });
      }
    } else if (op === 'complete') {
      const report = buildMissionFinalReport(m, 'zakończono ręcznie przez użytkownika');
      const reportAssetId = usePg ? null : await saveMissionReportToVault(m, report);
      const patch = { status: 'completed' as const, finalReport: report, reportAssetId: reportAssetId ?? m.reportAssetId };
      const updated = usePg
        ? await getPgRepos().persistentMissions.update(id, patch)
        : new PersistentMissionRepo(getDatabase()).update(id, patch);
      sendJson(res, 200, { mission: updated });
    } else if (op === 'cancel') {
      const patch = { status: 'cancelled' as const, checkpoint: { ...m.checkpoint, pendingReason: undefined, pendingStepId: undefined } };
      const updated = usePg
        ? await getPgRepos().persistentMissions.update(id, patch)
        : new PersistentMissionRepo(getDatabase()).update(id, patch);
      sendJson(res, 200, { mission: updated });
    }
    return true;
  }

  return false;
}
