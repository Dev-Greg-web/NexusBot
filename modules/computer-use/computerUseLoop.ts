import { randomUUID } from 'node:crypto';
import type { RouteRequest } from '../router/router.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import { computerUseService } from './computerUseService.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { computerToolCallFingerprint } from './computerUseToolCalls.ts';
import { createLoopRepeatGuard } from './loopRepeatGuard.ts';
import { repairCompleteMissingComputerToolClose } from './computerUseTagRepair.ts';
import { parseComputerToolCallsWithDiscovery } from './computerUseToolDiscovery.ts';
import { setTaskPresentationRequirements } from '../presentations/presentationEngineRunner.ts';
import { createPresentationLoopState } from '../presentations/presentationLoopGuard.ts';
import {
  buildToolResultsUserMessage,
  checkPresentationRepeatGuards,
  finalizeComputerUseLoop,
  handleDelegationTags,
  recordToolExecutionObservability,
  type RunComputerUseLoopOptions,
  type RunComputerUseLoopResult,
} from './computerUseLoopHelpers.ts';
import {
  createLoopDesktopObserver,
  formatToolFeedbackLine,
  formatToolStepPayload,
  maybeHandlePresentationResult,
  runFollowUpModelTurn,
  supportsVision,
} from './computerUseLoopFeedback.ts';
import { getLastDesktopSnapshot } from './postActionExecution.ts';
import type { PresentationVerificationReport } from '../presentations/presentationRequirements.ts';
import { createWorkflowExecutionHistory, type ComputerUseLoopOutcome, type WorkflowStageAggregation } from './workflowOutcomeAggregation.ts';
import { describeTaskTool, redactObservabilityText } from '../tasks/taskObservability.ts';
import { attemptSingleToolArgRepair } from '../tasks/taskToolRepair.ts';
import { isWeakToolCallModel } from '../router/modelSuitability.ts';
import { enforceVerifiedActionClaim, type ExecutedToolEvidence } from './actionClaimGuard.ts';
export { agentHasAnyComputerPermission, buildComputerUsePromptBlock, parseComputerToolCalls } from './computerUseToolCalls.ts';
export { supportsVision };
export type { ParsedComputerToolCall } from './computerUseToolCalls.ts';

const DEFAULT_MAX_TURNS = 10;
const FULL_AUTONOMOUS_MAX_TURNS = 20;

export async function runComputerUseLoop(opts: RunComputerUseLoopOptions): Promise<RunComputerUseLoopResult> {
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
          const del = await handleDelegationTags({ lastText, onDelegate: opts.onDelegate, emit: opts.emit });
          lastText = del.lastText;
          if (del.failed) { terminalOutcome = 'FAILED'; failureReason = del.failureReason; break; }
          if (del.partialFailure) delegationPartialFailure = true;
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
        const guard = checkPresentationRepeatGuards({
          toolName: call.name, args: call.args, callKey, callPayload, pres, repeatGuard,
          failedPresentationFingerprints, warnedRepeatedPresCreate, feedbackParts,
        });
        warnedRepeatedPresCreate = guard.warnedRepeatedPresCreate;
        if (guard.action === 'skip') continue;
        if (guard.action === 'fail') {
          if (guard.failureReason) { terminalOutcome = 'FAILED'; failureReason = guard.failureReason; }
          if (guard.stopAfterBatch) { stopAfterBatch = true; break; }
          break;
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
        let res: Awaited<ReturnType<typeof computerUseService.executeTool>>;
        try {
          res = await computerUseService.executeTool({ agent: opts.agent, toolName: call.name, args: call.args, taskId, executionId: currentExecutionId, signal: loopSignal,
            guiOnly: opts.guiOnly, beforeDispatch: (meta) => opts.beforeToolDispatch?.(call.name, meta) });
        } catch (err) {
          opts.onToolEvent?.({ status: 'failed', toolName: call.name, executionId: currentExecutionId, summary, durationMs: Date.now() - stepStartedAt,
            safeErrorMessage: redactObservabilityText(err instanceof Error ? err.message : 'Tool execution failed.'), sideEffectState: isMutatingTool ? 'possible' : 'none' });
          throw err;
        }
        opts.onToolEvent?.({ status: res.ok ? 'completed' : 'failed', toolName: call.name, executionId: currentExecutionId, summary,
          durationMs: res.durationMs ?? Date.now() - stepStartedAt, safeErrorMessage: res.ok ? undefined : redactObservabilityText(res.error ?? 'Tool execution failed.'),
          sideEffectState: isMutatingTool && (res.ok || res.status === 'error') ? 'possible' : 'none' });
        recordToolExecutionObservability({
          taskId, taskRunId: opts.taskRunId, agentId: opts.agent.id, executionId: currentExecutionId,
          toolName: call.name, callArgs: call.args, callKey, isMutating: isMutatingTool, summary, res,
          history, executedEvidence, repeatGuard, failedPresentationFingerprints,
          createdMediaIds, createdQuizIds, createdDeckIds,
        });
        if (res.ok) lastCompletedAction = summary;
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

      buildToolResultsUserMessage({
        conversation, lastText, feedbackParts, feedbackImages, allowRepairTurn, pres, desktopObserver,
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
    const fin = await finalizeComputerUseLoop({
      taskId, terminalOutcome, failureReason, delegationPartialFailure, history, pres,
      presentationRequirements: opts.presentationRequirements, aborted: Boolean(opts.signal?.aborted),
      emitToolStep: opts.emitToolStep, desktopObserver, recordEmergencyStop,
    });
    finalReport = fin.finalReport;
    stageSummary = fin.stageSummary;
    terminalOutcome = fin.terminalOutcome;
    failureReason = fin.failureReason;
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
