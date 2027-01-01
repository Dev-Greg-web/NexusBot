import path from 'node:path';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';
import type { RouteRequest, RouterEvent } from '../router/router.ts';
import type { DelegationBatchResult } from '../agents/delegationDispatcher.ts';
import { parseDelegateTags, stripDelegateTags, type ParsedDelegateTag } from '../agents/delegationParser.ts';
import { buildPresentationPhaseHint, finalizePresentationReport, type PresentationLoopState } from '../presentations/presentationLoopGuard.ts';
import type { PresentationRequirementsContract, PresentationVerificationReport, VisualQaStatus } from '../presentations/presentationRequirements.ts';
import { clearTaskPresentationRequirements } from '../presentations/presentationEngineRunner.ts';
import { recordComputerUseInspectVerification, recordComputerUseToolArtifact } from '../tasks/taskObservability.ts';
import type { ToolStepPayload } from '../tools/toolRunner.ts';
import type { ExecutedToolEvidence } from './actionClaimGuard.ts';
import { computerUseService } from './computerUseService.ts';
import type { createLoopDesktopObserver } from './computerUseLoopFeedback.ts';
import type { LoopRepeatGuard } from './loopRepeatGuard.ts';
import { aggregateComputerUseOutcome, type ComputerUseLoopOutcome, type WorkflowExecutionHistory, type WorkflowStageAggregation } from './workflowOutcomeAggregation.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

export async function handleDelegationTags(opts: {
  lastText: string;
  onDelegate: (tags: ParsedDelegateTag[]) => Promise<DelegationBatchResult>;
  emit: (event: RouterEvent) => void;
}): Promise<{ handled: boolean; lastText: string; failed?: boolean; failureReason?: string; partialFailure?: boolean }> {
  const delegateTags = parseDelegateTags(opts.lastText);
  if (delegateTags.length === 0) return { handled: false, lastText: opts.lastText };
  const batch = await opts.onDelegate(delegateTags);
  let nextText = stripDelegateTags(opts.lastText);
  if (batch.allFailed) {
    return { handled: true, lastText: nextText, failed: true, failureReason: batch.statusNote ?? 'All delegated agent calls failed.' };
  }
  if (batch.records.length > 0) {
    const divider = nextText.trim() ? '\n\n---\n\n' : '';
    nextText = `${nextText}${divider}${batch.summaryContext}${batch.statusNote ? `\n\n${batch.statusNote}` : ''}`;
    opts.emit({ type: 'delta', text: nextText, replace: true });
  }
  return { handled: true, lastText: nextText, partialFailure: batch.partialFailure };
}

export function checkPresentationRepeatGuards(opts: {
  toolName: string;
  args: Record<string, unknown>;
  callKey: string;
  callPayload: string;
  pres: PresentationLoopState;
  repeatGuard: LoopRepeatGuard;
  failedPresentationFingerprints: Set<string>;
  warnedRepeatedPresCreate: boolean;
  feedbackParts: string[];
}): { action: 'continue' | 'skip' | 'fail'; warnedRepeatedPresCreate: boolean; failureReason?: string; stopAfterBatch?: boolean } {
  const { toolName, args, callKey, callPayload, pres, repeatGuard, failedPresentationFingerprints, feedbackParts } = opts;
  let warned = opts.warnedRepeatedPresCreate;

  if (!repeatGuard.canExecute(toolName, callKey, toolName === 'presentation_create' && pres.phase !== 'idle')) {
    if (toolName === 'presentation_create' && pres.inspectedValid && (pres.phase === 'render' || pres.phase === 'visual_review')) {
      if (!warned) {
        warned = true;
        feedbackParts.push(`[SKIPPED] presentation_create was blocked because "${pres.outputPath}" is already created and passed presentation_inspect (Visual QA: ${pres.visualQaStatus}). Do NOT call presentation_create again. Write your concise final summary now.`);
        return { action: 'skip', warnedRepeatedPresCreate: warned };
      }
      return { action: 'fail', warnedRepeatedPresCreate: warned, stopAfterBatch: true };
    }
    return { action: 'fail', warnedRepeatedPresCreate: warned, failureReason: `Repeated or out-of-order ${toolName} request rejected.`, stopAfterBatch: true };
  }
  repeatGuard.recordAttempt(toolName, callKey);
  if (toolName === 'presentation_create' && failedPresentationFingerprints.has(callKey)) {
    return { action: 'fail', warnedRepeatedPresCreate: warned, failureReason: 'The model repeated an identical invalid presentation_create payload; repair rejected without re-execution.', stopAfterBatch: true };
  }
  if (toolName === 'presentation_create' && (pres.repairCount > 0 || pres.slideCountRepairCount > 0) && callPayload === pres.failedCreatePayload) {
    return { action: 'fail', warnedRepeatedPresCreate: warned, failureReason: 'The model repeated the identical invalid presentation_create payload; repair rejected without re-execution.' };
  }
  if (toolName === 'presentation_inspect' || toolName === 'presentation_render_previews') {
    const requestedPath = typeof args.filePath === 'string' ? path.resolve(args.filePath) : '';
    const expectedPhase = toolName === 'presentation_inspect' ? 'inspect' : 'render';
    const sameArtifact = requestedPath.toLowerCase() === pres.outputPath.toLowerCase();
    const isIdempotentInspect = toolName === 'presentation_inspect' && pres.inspectedValid && sameArtifact;
    const isIdempotentRender = toolName === 'presentation_render_previews' && pres.visualQaStatus === 'PASSED' && sameArtifact;
    if (!isIdempotentInspect && !isIdempotentRender && (pres.phase !== expectedPhase || !sameArtifact)) {
      return { action: 'fail', warnedRepeatedPresCreate: warned, failureReason: `${toolName} was called out of order or for a different artifact path.`, stopAfterBatch: true };
    }
  }
  return { action: 'continue', warnedRepeatedPresCreate: warned };
}

export function recordToolExecutionObservability(opts: {
  taskId: string;
  taskRunId?: string;
  agentId: string;
  executionId: string;
  toolName: string;
  callArgs: Record<string, unknown>;
  callKey: string;
  isMutating: boolean;
  summary: string;
  res: { ok: boolean; raw?: unknown; verified?: boolean; error?: string };
  history: WorkflowExecutionHistory;
  executedEvidence: ExecutedToolEvidence[];
  repeatGuard: LoopRepeatGuard;
  failedPresentationFingerprints: Set<string>;
  createdMediaIds: Set<string>;
  createdQuizIds: Set<string>;
  createdDeckIds: Set<string>;
}): void {
  const { taskId, taskRunId, agentId, executionId, toolName, callArgs, callKey, isMutating, summary, res } = opts;
  recordComputerUseToolArtifact({ taskId, taskRunId, agentId, executionId, toolName, args: callArgs, raw: res.raw, ok: res.ok, verified: res.verified });
  if (res.ok && res.raw && typeof res.raw === 'object') {
    const rawObj = res.raw as { mediaAssetId?: unknown; quizId?: unknown; deckId?: unknown };
    if (typeof rawObj.mediaAssetId === 'string' && rawObj.mediaAssetId) opts.createdMediaIds.add(rawObj.mediaAssetId);
    if (typeof rawObj.quizId === 'string' && rawObj.quizId) opts.createdQuizIds.add(rawObj.quizId);
    if (typeof rawObj.deckId === 'string' && rawObj.deckId) opts.createdDeckIds.add(rawObj.deckId);
  }
  recordComputerUseInspectVerification({ taskId, toolName, args: callArgs, raw: res.raw, ok: res.ok, verified: res.verified });
  const autoInspect = (res.raw as { autoPipeline?: { inspectResult?: { raw?: unknown; ok: boolean; verified?: boolean } } } | undefined)?.autoPipeline?.inspectResult;
  if (autoInspect) {
    const autoPath = String((res.raw as { outputPath?: unknown } | undefined)?.outputPath ?? callArgs.outputPath ?? '');
    recordComputerUseInspectVerification({ taskId, toolName: 'presentation_inspect', args: { filePath: autoPath }, raw: autoInspect.raw, ok: autoInspect.ok, verified: autoInspect.verified });
  }
  opts.history.recordToolResult({ toolName, callArgs, res: res as never, summary });
  opts.executedEvidence.push({ toolName, ok: res.ok, verified: Boolean(res.verified), error: res.error });
  const preflightBlocked = !res.ok && /FOCUS_PREFLIGHT_FAILED|FOCUS_CHANGED|GUI_PERMISSION_DECLINED|GUI_PERMISSION_CANCELLED/i.test(res.error ?? '');
  opts.repeatGuard.recordResult(toolName, callKey, res.ok, isMutating, { preflightBlocked });
  if (toolName === 'presentation_create' && !res.ok && /schema validation failed|validation failed|missing required parameter|unknown parameter|invalid type|invalid value/i.test(res.error ?? '')) {
    opts.failedPresentationFingerprints.add(callKey);
  }
}

export function buildToolResultsUserMessage(opts: {
  conversation: RouteRequest['messages'];
  lastText: string;
  feedbackParts: string[];
  feedbackImages: Array<{ mimeType: string; data: string }>;
  allowRepairTurn: boolean;
  pres: PresentationLoopState;
  desktopObserver: ReturnType<typeof createLoopDesktopObserver> | null;
}): void {
  if (opts.feedbackImages.length > 0) {
    for (const msg of opts.conversation) { if (msg.images) delete msg.images; }
  }
  opts.conversation.push({ role: 'assistant', content: opts.lastText });
  const repairInstruction = opts.allowRepairTurn
    ? `\n\n${opts.pres.slideCountRepairHint ?? 'This is the allowed argument repair. Compare the exact error with the schema, then return one corrected presentation_create payload and do not call inspect/render yet.'}`
    : '';
  const delta = opts.desktopObserver?.consumePendingDelta();
  const deltaNote = delta && opts.desktopObserver ? `\n\n${opts.desktopObserver.formatDeltaForPrompt(delta)}` : '';
  const phaseHint = buildPresentationPhaseHint(opts.pres);
  const phaseNote = phaseHint ? `\n\n${phaseHint}` : '';
  opts.conversation.push({
    role: 'user',
    content: `Computer Use tool results:\n\n${opts.feedbackParts.join('\n\n')}${deltaNote}${repairInstruction}${phaseNote}\n\nVerify the result or issue the next <computer_tool ... /> call. When complete and verified, report the final outcome clearly without emitting more <computer_tool> tags.`,
    images: opts.feedbackImages.length > 0 ? opts.feedbackImages : undefined,
  });
}

export interface RunComputerUseLoopOptions {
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
}

export interface RunComputerUseLoopResult {
  finalText: string;
  executedCount: number;
  taskId: string;
  outcome: ComputerUseLoopOutcome;
  failureReason?: string;
  visualQaStatus?: VisualQaStatus;
  presentationReport?: PresentationVerificationReport;
  stageSummary?: WorkflowStageAggregation;
  createdArtifacts?: { mediaIds: string[]; quizIds: string[]; deckIds: string[] };
}

export async function finalizeComputerUseLoop(opts: {
  taskId: string;
  terminalOutcome: ComputerUseLoopOutcome;
  failureReason?: string;
  delegationPartialFailure: boolean;
  history: WorkflowExecutionHistory;
  pres: PresentationLoopState;
  presentationRequirements?: PresentationRequirementsContract;
  aborted: boolean;
  emitToolStep: (step: ToolStepPayload) => void;
  desktopObserver: ReturnType<typeof createLoopDesktopObserver> | null;
  recordEmergencyStop: () => void;
}): Promise<{
  terminalOutcome: ComputerUseLoopOutcome;
  failureReason?: string;
  finalReport: PresentationVerificationReport | null;
  stageSummary: WorkflowStageAggregation;
}> {
  opts.desktopObserver?.stop();
  opts.recordEmergencyStop();
  const finalReport = finalizePresentationReport(opts.pres, opts.presentationRequirements, opts.emitToolStep);
  const rawOutcome: 'STOPPED' | 'FAILED' | 'CANCELLED' | 'COMPLETED' =
    opts.terminalOutcome === 'PARTIALLY_COMPLETED' ? 'COMPLETED' : opts.terminalOutcome;
  const stageSummary = aggregateComputerUseOutcome({
    rawOutcome,
    failureReason: opts.failureReason,
    history: opts.history,
    presentationReport: finalReport,
    aborted: opts.aborted,
    emergencyStopped: killSwitch.isStopped(),
  });
  let terminalOutcome = stageSummary.outcome;
  if (opts.delegationPartialFailure && terminalOutcome === 'COMPLETED') {
    terminalOutcome = 'PARTIALLY_COMPLETED';
  }
  const failureReason = stageSummary.workflowError ?? opts.failureReason;
  const lifecycleOutcome = terminalOutcome === 'PARTIALLY_COMPLETED' ? 'COMPLETED' : terminalOutcome;
  if (lifecycleOutcome !== 'STOPPED' && !killSwitch.isStopped()) {
    try {
      const cleanup = await computerUseService.finalizeTaskLifecycle(opts.taskId, lifecycleOutcome);
      if (cleanup.apps.length > 0) {
        opts.emitToolStep({
          id: `cu-cleanup-${Date.now()}`,
          kind: 'tool_call',
          title: 'App Lifecycle Cleanup',
          text: cleanup.summary,
          status: cleanup.apps.some((a) => a.status === 'error') ? 'error' : 'done',
          timestamp: Date.now(),
        });
      }
    } catch { /* Never block releasing desktop control on cleanup errors */ }
  }
  clearTaskPresentationRequirements(opts.taskId);
  computerUseService.clearActiveTask(opts.taskId, lifecycleOutcome);
  return { terminalOutcome, failureReason, finalReport, stageSummary };
}
