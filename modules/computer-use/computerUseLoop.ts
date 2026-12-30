import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import type { RouteRequest, RouterEvent } from '../router/router.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import type { ToolStepPayload } from '../tools/toolRunner.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';
import { computerUseService } from './computerUseService.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { computerToolCallFingerprint } from './computerUseToolCalls.ts';
import { createLoopRepeatGuard } from './loopRepeatGuard.ts';
import { createShadowCheckpoint, rollbackToCheckpoint } from './gitSafeService.ts';
import { repairCompleteMissingComputerToolClose } from './computerUseTagRepair.ts';
import { parseComputerToolCallsWithDiscovery } from './computerUseToolDiscovery.ts';
import { clearTaskPresentationRequirements, setTaskPresentationRequirements } from '../presentations/presentationEngineRunner.ts';
import { buildPresentationPhaseHint, createPresentationLoopState, finalizePresentationReport } from '../presentations/presentationLoopGuard.ts';
import {
  createLoopDesktopObserver,
  formatToolFeedbackLine,
  formatToolStepPayload,
  maybeHandlePresentationResult,
  runFollowUpModelTurn,
  supportsVision,
} from './computerUseLoopFeedback.ts';
import { getLastDesktopSnapshot } from './postActionExecution.ts';
import type { PresentationRequirementsContract, PresentationVerificationReport, VisualQaStatus } from '../presentations/presentationRequirements.ts';
import { aggregateComputerUseOutcome, createWorkflowExecutionHistory, type ComputerUseLoopOutcome, type WorkflowStageAggregation } from './workflowOutcomeAggregation.ts';
import { describeTaskTool, recordComputerUseInspectVerification, recordComputerUseToolArtifact, redactObservabilityText } from '../tasks/taskObservability.ts';
import { attemptSingleToolArgRepair } from '../tasks/taskToolRepair.ts';
import { parseDelegateTags, stripDelegateTags, type ParsedDelegateTag } from '../agents/delegationParser.ts';
import type { DelegationBatchResult } from '../agents/delegationDispatcher.ts';
import { isWeakToolCallModel } from '../router/modelSuitability.ts';
import { enforceVerifiedActionClaim, type ExecutedToolEvidence } from './actionClaimGuard.ts';
export { agentHasAnyComputerPermission, buildComputerUsePromptBlock, parseComputerToolCalls } from './computerUseToolCalls.ts';
export { supportsVision };
export type { ParsedComputerToolCall } from './computerUseToolCalls.ts';

const DEFAULT_MAX_TURNS = 10;
const FULL_AUTONOMOUS_MAX_TURNS = 20;

export async function runComputerUseLoop(opts: {
  agent: AgentRecord;
  routeConfig: Omit<RouteRequest, 'messages'>;
  baseMessages: RouteRequest['messages'];
  initialAssistantText: string;
  taskId?: string;
  taskRunId?: string;
  executionId?: string;
  taskSummary?: string;
  usedProvider?: ProviderId;
  usedModelId?: string;
  guiOnly?: boolean;
  presentationRequirements?: PresentationRequirementsContract;
  emit: (event: RouterEvent) => void;
  emitToolStep: (step: ToolStepPayload) => void;
  beforeToolDispatch?: (toolName: string, meta?: { mutating: boolean }) => void;
  onToolEvent?: (event: { status: 'started' | 'completed' | 'failed'; toolName: string; executionId: string; summary: string; durationMs?: number; safeErrorMessage?: string; sideEffectState: 'none' | 'possible' }) => void;
  onDelegate?: (tags: ParsedDelegateTag[]) => Promise<DelegationBatchResult>;
  signal?: AbortSignal;
}): Promise<{
  finalText: string;
  executedCount: number;
  taskId: string;
  outcome: ComputerUseLoopOutcome;
  failureReason?: string;
  visualQaStatus?: VisualQaStatus;
  presentationReport?: PresentationVerificationReport;
  stageSummary?: WorkflowStageAggregation;
  createdArtifacts?: { mediaIds: string[]; quizIds: string[]; deckIds: string[] };
}> {
  const settings = computerUseService.getSettings();
  const maxTurns = settings.mode === 'full_autonomous' ? FULL_AUTONOMOUS_MAX_TURNS : DEFAULT_MAX_TURNS;
  const taskId = opts.taskId ?? `cu-task-${randomUUID().slice(0, 8)}`;
  let lastText = opts.initialAssistantText;
  let executedCount = 0;
  let currentProvider = opts.usedProvider;
  let currentModelId = opts.usedModelId;
  let currentExecutionId = opts.executionId ?? taskId;
  let emergencyStopRecorded = false;
  const recordEmergencyStop = () => {
    if (!killSwitch.isStopped() || emergencyStopRecorded) return;
    emergencyStopRecorded = true;
    emitTaskEvent({ type: 'task.emergency_stop', taskId, agentId: opts.agent.id,
      reason: 'Emergency Stop activated during this task.', timestamp: new Date().toISOString(), sideEffectState: 'possible' });
  };
  const conversation: RouteRequest['messages'] = [...opts.baseMessages];
  if (opts.presentationRequirements) setTaskPresentationRequirements(taskId, opts.presentationRequirements);
  computerUseService.setActiveTask(taskId, opts.taskSummary ?? `${opts.agent.name} autonomous task`);
  const loopSignal = killSwitch.combineSignal(opts.signal);
  let terminalOutcome: ComputerUseLoopOutcome = 'COMPLETED';
  let failureReason: string | undefined;
  const repeatGuard = createLoopRepeatGuard();
  const failedPresentationFingerprints = new Set<string>();
  const history = createWorkflowExecutionHistory();
  let finalReport: PresentationVerificationReport | null = null;
  let stageSummary: WorkflowStageAggregation | undefined;
  let stopAfterBatch = false;
  let allowRepairTurn = false;
  let delegationPartialFailure = false;
  const pres = createPresentationLoopState();
  let warnedRepeatedPresCreate = false;
  const createdMediaIds = new Set<string>();
  const createdQuizIds = new Set<string>();
  const createdDeckIds = new Set<string>();
  const desktopObserver = createLoopDesktopObserver(taskId, loopSignal);
  const executedEvidence: ExecutedToolEvidence[] = [];

  try {
    for (let turn = 0; turn < maxTurns; turn++) {
      const recordEmitted = () => opts.emitToolStep({ id: `cu-stop-${Date.now()}`, kind: 'tool_error', title: 'EMERGENCY STOP', text: 'Global Emergency Stop activated — workflow halted immediately.', status: 'error', timestamp: Date.now() });
      if (killSwitch.isStopped()) { recordEmergencyStop(); terminalOutcome = 'STOPPED'; recordEmitted(); break; }
      const canContinue = await computerUseService.waitWhilePaused(loopSignal);
      if (!canContinue || killSwitch.isStopped() || loopSignal.aborted) { terminalOutcome = killSwitch.isStopped() ? 'STOPPED' : 'CANCELLED'; break; }

      let { availableTools, knownTools, parsed } = await parseComputerToolCallsWithDiscovery(lastText, loopSignal);
      const completedTag = repairCompleteMissingComputerToolClose(lastText, parsed, knownTools);
      if (completedTag) { lastText = completedTag.text; parsed = completedTag.parsed; }
      const toolMetaMap = new Map(availableTools.map((tool) => [tool.name, tool]));
      if (parsed.errors.length && parsed.hasToolSyntax && !killSwitch.isStopped() && !loopSignal.aborted) {
        const rb = opts.routeConfig.recoveryBudget;
        console.warn('[cu-loop-tool-rejected]', { taskId, turn, provider: currentProvider, modelId: currentModelId, tool: parsed.failedToolName, errorStage: parsed.errorStage, errorPosition: parsed.errorPosition, safeContext: parsed.safeContext, error: parsed.errors[0], retrying: Boolean(rb && rb.used < rb.max) });
        const repair = await attemptSingleToolArgRepair({
          routeConfig: opts.routeConfig, messages: conversation, rawOutput: lastText, parsed, availableTools,
          knownTools: new Set(availableTools.map((t) => t.name)), providerId: currentProvider, modelId: currentModelId, signal: loopSignal,
          onFallback: (fb) => opts.emit({ type: 'fallback', ...fb }),
        });
        currentProvider = repair.providerId;
        currentModelId = repair.modelId;
        if (killSwitch.isStopped()) { recordEmergencyStop(); terminalOutcome = 'STOPPED'; break; }
        if (loopSignal.aborted) { terminalOutcome = 'CANCELLED'; break; }
        if (repair.repaired) { lastText = repair.output; parsed = repair.parsed; }
        else if (repair.errorMessage) { terminalOutcome = 'FAILED'; failureReason = `INVALID_TOOL_ARGUMENTS: Computer Use repair failed: ${repair.errorMessage}`; break; }
        else { parsed = repair.parsed; }
      }
      if (parsed.errors.length) {
        const stage = parsed.errorStage ? ` [${parsed.errorStage}]` : '';
        terminalOutcome = 'FAILED';
        failureReason = `INVALID_TOOL_ARGUMENTS${stage}: Computer Use call rejected: ${parsed.errors[0]}`;
        break;
      }
      const calls = parsed.calls;
      if (calls.length === 0) {
        if (opts.onDelegate && !killSwitch.isStopped() && !loopSignal.aborted) {
          const delegateTags = parseDelegateTags(lastText);
          if (delegateTags.length > 0) {
            const batch = await opts.onDelegate(delegateTags);
            lastText = stripDelegateTags(lastText);
            if (batch.allFailed) {
              terminalOutcome = 'FAILED';
              failureReason = batch.statusNote ?? 'All delegated agent calls failed.';
              break;
            }
            if (batch.records.length > 0) {
              if (batch.partialFailure) delegationPartialFailure = true;
              const divider = lastText.trim() ? '\n\n---\n\n' : '';
              lastText = `${lastText}${divider}${batch.summaryContext}${batch.statusNote ? `\n\n${batch.statusNote}` : ''}`;
              opts.emit({ type: 'delta', text: lastText, replace: true });
            }
          }
        }
        if (pres.failedCreatePayload) {
          terminalOutcome = 'FAILED';
          failureReason = pres.lastCreateError ?? 'The allowed presentation_create repair did not produce a corrected tool call.';
        } else if (pres.phase === 'inspect') {
          terminalOutcome = 'FAILED';
          failureReason = 'Presentation workflow stopped before presentation_inspect verified the newly created artifact.';
        }
        break;
      }

      const feedbackParts: string[] = [];
      const feedbackImages: Array<{ mimeType: string; data: string }> = [];
      stopAfterBatch = false;
      allowRepairTurn = false;
      const canSeeImages = supportsVision(currentProvider, currentModelId);
      repeatGuard.beginBatch();

      const maxBatch = 8;
      if (calls.length > maxBatch) {
        feedbackParts.push(`[NOTE] ${calls.length - maxBatch} additional tool call(s) exceeded the ${maxBatch}-call per-turn limit and were skipped. Issue them on the next turn.`);
      }
      let lastCompletedAction: string | undefined;
      const batchCalls = calls.slice(0, maxBatch);
      for (let callIdx = 0; callIdx < batchCalls.length; callIdx++) {
        const call = batchCalls[callIdx];
        const nextCall = batchCalls[callIdx + 1];
        const nextAction = nextCall ? describeTaskTool(nextCall.name, nextCall.args) : undefined;
        if (killSwitch.isStopped()) {
          opts.emitToolStep({ id: `cu-stop-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, kind: 'tool_error', title: `${call.name} [blocked]`, text: 'EMERGENCY STOP active — subsequent action not dispatched.', status: 'error', timestamp: Date.now() });
          break;
        }
        const stillAllowed = await computerUseService.waitWhilePaused(loopSignal);
        if (!stillAllowed || killSwitch.isStopped()) break;

        const callPayload = JSON.stringify(call.args);
        const callKey = computerToolCallFingerprint(call.name, call.args);
        if (!repeatGuard.canExecute(call.name, callKey, call.name === 'presentation_create' && pres.phase !== 'idle')) {
          if (call.name === 'presentation_create' && pres.inspectedValid && (pres.phase === 'render' || pres.phase === 'visual_review')) {
            if (!warnedRepeatedPresCreate) {
              warnedRepeatedPresCreate = true;
              feedbackParts.push(`[SKIPPED] presentation_create was blocked because "${pres.outputPath}" is already created and passed presentation_inspect (Visual QA: ${pres.visualQaStatus}). Do NOT call presentation_create again. Write your concise final summary now.`);
              continue;
            }
            stopAfterBatch = true;
            break;
          }
          terminalOutcome = 'FAILED'; failureReason = `Repeated or out-of-order ${call.name} request rejected.`; stopAfterBatch = true; break;
        }
        repeatGuard.recordAttempt(call.name, callKey);
        if (call.name === 'presentation_create' && failedPresentationFingerprints.has(callKey)) {
          terminalOutcome = 'FAILED';
          failureReason = 'The model repeated an identical invalid presentation_create payload; repair rejected without re-execution.';
          stopAfterBatch = true;
          break;
        }
        if (call.name === 'presentation_create' && (pres.repairCount > 0 || pres.slideCountRepairCount > 0) && callPayload === pres.failedCreatePayload) {
          terminalOutcome = 'FAILED';
          failureReason = 'The model repeated the identical invalid presentation_create payload; repair rejected without re-execution.';
          break;
        }
        if (call.name === 'presentation_inspect' || call.name === 'presentation_render_previews') {
          const requestedPath = typeof call.args.filePath === 'string' ? path.resolve(call.args.filePath) : '';
          const expectedPhase = call.name === 'presentation_inspect' ? 'inspect' : 'render';
          const sameArtifact = requestedPath.toLowerCase() === pres.outputPath.toLowerCase();
          const isIdempotentInspect = call.name === 'presentation_inspect' && pres.inspectedValid && sameArtifact;
          const isIdempotentRender = call.name === 'presentation_render_previews' && pres.visualQaStatus === 'PASSED' && sameArtifact;
          if (!isIdempotentInspect && !isIdempotentRender && (pres.phase !== expectedPhase || !sameArtifact)) {
            terminalOutcome = 'FAILED';
            failureReason = `${call.name} was called out of order or for a different artifact path.`;
            stopAfterBatch = true;
            break;
          }
        }

        const stepId = `cu-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const stepStartedAt = Date.now();
        const summary = describeTaskTool(call.name, call.args);
        emitTaskEvent({
          type: 'task.progress', taskId, agentId: opts.agent.id, runId: opts.taskRunId,
          phase: 'WAITING_FOR_TOOL', stage: 'waiting_for_tool', summary,
          currentAction: summary, lastAction: lastCompletedAction, nextAction,
          stepNumber: executedCount + 1, completedSteps: executedCount,
        });
        opts.onToolEvent?.({ status: 'started', toolName: call.name, executionId: currentExecutionId, summary, sideEffectState: 'none' });
        const isMutatingTool = toolMetaMap.get(call.name)?.mutating !== false;
        const rawWorkspaceArg =
          (typeof call.args.cwd === 'string' && call.args.cwd.trim()) ||
          (typeof call.args.workspaceDir === 'string' && call.args.workspaceDir.trim()) ||
          (typeof call.args.filePath === 'string' && call.args.filePath.trim() ? path.dirname(call.args.filePath.trim()) : '') ||
          (typeof call.args.path === 'string' && call.args.path.trim() ? path.dirname(call.args.path.trim()) : '');
        const checkpointDir = isMutatingTool && rawWorkspaceArg ? rawWorkspaceArg : '';
        const checkpointHash = checkpointDir ? await createShadowCheckpoint(checkpointDir, taskId) : null;
        let res: Awaited<ReturnType<typeof computerUseService.executeTool>>;
        try {
          res = await computerUseService.executeTool({ agent: opts.agent, toolName: call.name, args: call.args, taskId, executionId: currentExecutionId, signal: loopSignal,
            guiOnly: opts.guiOnly, beforeDispatch: (meta) => opts.beforeToolDispatch?.(call.name, meta) });
        } catch (err) {
          if (checkpointDir && checkpointHash) {
            const rolledBack = await rollbackToCheckpoint(checkpointDir, checkpointHash);
            if (rolledBack) {
              emitTaskEvent({
                type: 'task.progress', taskId, agentId: opts.agent.id, runId: opts.taskRunId,
                phase: 'RUNNING', stage: 'analyzing_result',
                summary: `Rollback Git checkpoint ${checkpointHash.slice(0, 8)} after ${call.name} exception`,
                lastAction: lastCompletedAction, stepNumber: executedCount + 1, completedSteps: executedCount,
              });
            }
          }
          opts.onToolEvent?.({ status: 'failed', toolName: call.name, executionId: currentExecutionId, summary, durationMs: Date.now() - stepStartedAt,
            safeErrorMessage: redactObservabilityText(err instanceof Error ? err.message : 'Tool execution failed.'), sideEffectState: isMutatingTool ? 'possible' : 'none' });
          throw err;
        }
        if (checkpointDir && checkpointHash && (!res.ok || (res.verified === false && res.status === 'error'))) {
          const rolledBack = await rollbackToCheckpoint(checkpointDir, checkpointHash);
          if (rolledBack) {
            emitTaskEvent({
              type: 'task.progress', taskId, agentId: opts.agent.id, runId: opts.taskRunId,
              phase: 'RUNNING', stage: 'analyzing_result',
              summary: `Rollback Git checkpoint ${checkpointHash.slice(0, 8)} after ${call.name} failed`,
              lastAction: lastCompletedAction, stepNumber: executedCount + 1, completedSteps: executedCount,
            });
          }
        }
        opts.onToolEvent?.({ status: res.ok ? 'completed' : 'failed', toolName: call.name, executionId: currentExecutionId, summary,
          durationMs: res.durationMs ?? Date.now() - stepStartedAt, safeErrorMessage: res.ok ? undefined : redactObservabilityText(res.error ?? 'Tool execution failed.'),
          sideEffectState: isMutatingTool && (res.ok || res.status === 'error') ? 'possible' : 'none' });
        recordComputerUseToolArtifact({ taskId, taskRunId: opts.taskRunId, agentId: opts.agent.id, executionId: currentExecutionId, toolName: call.name, args: call.args, raw: res.raw, ok: res.ok, verified: res.verified });
        if (res.ok && res.raw && typeof res.raw === 'object') {
          const rawObj = res.raw as { mediaAssetId?: unknown; quizId?: unknown; deckId?: unknown };
          if (typeof rawObj.mediaAssetId === 'string' && rawObj.mediaAssetId) createdMediaIds.add(rawObj.mediaAssetId);
          if (typeof rawObj.quizId === 'string' && rawObj.quizId) createdQuizIds.add(rawObj.quizId);
          if (typeof rawObj.deckId === 'string' && rawObj.deckId) createdDeckIds.add(rawObj.deckId);
        }
        recordComputerUseInspectVerification({ taskId, toolName: call.name, args: call.args, raw: res.raw, ok: res.ok, verified: res.verified });
        const autoInspect = (res.raw as { autoPipeline?: { inspectResult?: { raw?: unknown; ok: boolean; verified?: boolean } } } | undefined)?.autoPipeline?.inspectResult;
        if (autoInspect) {
          const autoPath = String((res.raw as { outputPath?: unknown } | undefined)?.outputPath ?? call.args.outputPath ?? '');
          recordComputerUseInspectVerification({ taskId, toolName: 'presentation_inspect', args: { filePath: autoPath }, raw: autoInspect.raw, ok: autoInspect.ok, verified: autoInspect.verified });
        }
        history.recordToolResult({ toolName: call.name, callArgs: call.args, res, summary });
        executedEvidence.push({ toolName: call.name, ok: res.ok, verified: Boolean(res.verified), error: res.error });
        const preflightBlocked = !res.ok && /FOCUS_PREFLIGHT_FAILED|FOCUS_CHANGED|GUI_PERMISSION_DECLINED|GUI_PERMISSION_CANCELLED/i.test(res.error ?? '');
        repeatGuard.recordResult(call.name, callKey, res.ok, toolMetaMap.get(call.name)?.mutating !== false, { preflightBlocked });
        if (res.ok) lastCompletedAction = summary;
        if (call.name === 'presentation_create' && !res.ok && /schema validation failed|validation failed|missing required parameter|unknown parameter|invalid type|invalid value/i.test(res.error ?? '')) {
          failedPresentationFingerprints.add(callKey);
        }
        executedCount += 1;

        const handled = maybeHandlePresentationResult({ state: pres, toolName: call.name, callArgs: call.args, callPayload, res, taskId, canSeeImages, requirements: opts.presentationRequirements, emitToolStep: opts.emitToolStep });
        if (handled) { if (handled.failed) { terminalOutcome = 'FAILED'; failureReason = handled.failureReason; } if (handled.allowRepairTurn) allowRepairTurn = true; if (handled.stopAfterBatch) stopAfterBatch = true; }
        if (desktopObserver && (call.name === 'computer_screenshot' || isMutatingTool)) desktopObserver.recordActionBaseline(getLastDesktopSnapshot(taskId));
        opts.emitToolStep(formatToolStepPayload({ stepId, toolName: call.name, originalName: call.originalName, res, startedAt: stepStartedAt }));
        feedbackParts.push(...formatToolFeedbackLine({ toolName: call.name, res, canSeeImages, feedbackImages }));
        if (stopAfterBatch) break;
      }

      if (stopAfterBatch && !allowRepairTurn) break;
      if (feedbackParts.length === 0 || killSwitch.isStopped()) break;

      const stagnation = repeatGuard.checkStagnation();
      if (stagnation) {
        feedbackParts.push(`[${stagnation.status}] ${stagnation.message}`);
      }

      emitTaskEvent({
        type: 'task.progress', taskId, agentId: opts.agent.id, runId: opts.taskRunId,
        phase: 'RUNNING', stage: 'analyzing_result', summary: 'Analiza wyników wykonanych operacji',
        lastAction: lastCompletedAction, stepNumber: executedCount, completedSteps: executedCount,
      });

      if (feedbackImages.length > 0) {
        for (const msg of conversation) { if (msg.images) delete msg.images; }
      }
      conversation.push({ role: 'assistant', content: lastText });
      const repairInstruction = allowRepairTurn
        ? `\n\n${pres.slideCountRepairHint ?? 'This is the allowed argument repair. Compare the exact error with the schema, then return one corrected presentation_create payload and do not call inspect/render yet.'}`
        : '';
      const delta = desktopObserver?.consumePendingDelta();
      const deltaNote = delta && desktopObserver ? `\n\n${desktopObserver.formatDeltaForPrompt(delta)}` : '';
      const phaseHint = buildPresentationPhaseHint(pres);
      const phaseNote = phaseHint ? `\n\n${phaseHint}` : '';
      conversation.push({
        role: 'user',
        content: `Computer Use tool results:\n\n${feedbackParts.join('\n\n')}${deltaNote}${repairInstruction}${phaseNote}\n\nVerify the result or issue the next <computer_tool ... /> call. When complete and verified, report the final outcome clearly without emitting more <computer_tool> tags.`,
        images: feedbackImages.length > 0 ? feedbackImages : undefined,
      });

      lastText = '';
      opts.emit({ type: 'delta', text: '\n\n' });
      emitTaskEvent({
        type: 'task.progress', taskId, agentId: opts.agent.id, runId: opts.taskRunId,
        phase: 'RUNNING', stage: 'planning_next_step', summary: 'Planowanie kolejnego kroku',
        lastAction: lastCompletedAction, stepNumber: executedCount + 1, completedSteps: executedCount,
      });
        const escalateWeakRepair = allowRepairTurn && isWeakToolCallModel(currentModelId) && opts.routeConfig.mode !== 'manual';
        const turnResult = await runFollowUpModelTurn({
          routeConfig: opts.routeConfig, messages: conversation, taskId, agentId: opts.agent.id, runId: opts.taskRunId,
          executionId: `${taskId}:turn-${turn + 1}`, completedOperationIds: repeatGuard.getCompletedOperationIds(),
          provider: escalateWeakRepair ? undefined : currentProvider, modelId: escalateWeakRepair ? undefined : currentModelId, lastCompletedAction,
          stepNumber: executedCount + 1, completedSteps: executedCount, emit: opts.emit, signal: loopSignal,
        });
        currentProvider = turnResult.provider; currentModelId = turnResult.modelId; lastText = turnResult.text;
        currentExecutionId = `${taskId}:turn-${turn + 1}`;
        if (turnResult.errored) { terminalOutcome = 'FAILED'; failureReason = turnResult.errorMessage || 'Computer Use follow-up turn failed.'; history.recordWorkflowError(failureReason); break; }
    }

    if (killSwitch.isStopped()) terminalOutcome = 'STOPPED';
    else if (opts.signal?.aborted && terminalOutcome === 'COMPLETED') terminalOutcome = 'CANCELLED';
    else if (pres.failedCreatePayload && terminalOutcome === 'COMPLETED') {
      terminalOutcome = 'FAILED';
      failureReason = failureReason ?? pres.lastCreateError ?? 'Last presentation_create failed validation and was not repaired.';
    }
  } catch (err) {
    recordEmergencyStop();
    terminalOutcome = killSwitch.isStopped() ? 'STOPPED' : opts.signal?.aborted ? 'CANCELLED' : 'FAILED';
    throw err;
  } finally {
    desktopObserver?.stop();
    recordEmergencyStop();
    finalReport = finalizePresentationReport(pres, opts.presentationRequirements, opts.emitToolStep);
    const rawOutcome = terminalOutcome;
    stageSummary = aggregateComputerUseOutcome({ rawOutcome, failureReason, history, presentationReport: finalReport, aborted: Boolean(opts.signal?.aborted), emergencyStopped: killSwitch.isStopped() });
    terminalOutcome = stageSummary.outcome;
    if (delegationPartialFailure && terminalOutcome === 'COMPLETED') {
      terminalOutcome = 'PARTIALLY_COMPLETED';
    }
    failureReason = stageSummary.workflowError ?? failureReason;
    const lifecycleOutcome = terminalOutcome === 'PARTIALLY_COMPLETED' ? 'COMPLETED' : terminalOutcome;
    if (lifecycleOutcome !== 'STOPPED' && !killSwitch.isStopped()) {
      try {
        const cleanup = await computerUseService.finalizeTaskLifecycle(taskId, lifecycleOutcome);
        if (cleanup.apps.length > 0) {
          opts.emitToolStep({ id: `cu-cleanup-${Date.now()}`, kind: 'tool_call', title: 'App Lifecycle Cleanup', text: cleanup.summary, status: cleanup.apps.some((a) => a.status === 'error') ? 'error' : 'done', timestamp: Date.now() });
        }
      } catch { /* Never block releasing desktop control on cleanup errors */ }
    }
    clearTaskPresentationRequirements(taskId);
    computerUseService.clearActiveTask(taskId, lifecycleOutcome);
  }
  const lastUserText = [...opts.baseMessages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const guarded = executedCount > 0 || terminalOutcome === 'COMPLETED'
    ? enforceVerifiedActionClaim({
        userIntentText: typeof lastUserText === 'string' ? lastUserText : '',
        assistantReply: lastText,
        executedTools: executedEvidence,
      })
    : { allowed: true, text: lastText };
  return {
    finalText: guarded.text,
    executedCount,
    taskId,
    outcome: terminalOutcome,
    failureReason,
    visualQaStatus: finalReport?.visualQaStatus,
    presentationReport: finalReport ?? undefined,
    stageSummary,
    createdArtifacts: {
      mediaIds: [...createdMediaIds],
      quizIds: [...createdQuizIds],
      deckIds: [...createdDeckIds],
    },
  };
}
