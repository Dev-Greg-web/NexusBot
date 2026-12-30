import type { DatabaseSync } from 'node:sqlite';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import type { WorkflowStageAggregation } from '../computer-use/workflowOutcomeAggregation.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import type { SqliteAgentMessageRepository } from '../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { SqliteProactiveRepository } from '../../shared/database/repositories/sqliteProactiveRepo.ts';
import type { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';
import type { TaskRecord, TaskRunRecord } from './taskInterfaces.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import { evaluateGoalsForPlan } from '../proactive/goalEngine.ts';
import { classifyFailureOutcome, evaluatePlanStatus, recoverFailedChildTask } from '../orchestrator/orchestrationEngine.ts';
import { ORCHESTRATOR_ID } from '../orchestrator/systemOrchestrator.ts';
import { emitTaskFailure, redactObservabilityText } from './taskObservability.ts';
import { verifyTaskResult } from './taskVerifier.ts';
import { updateBackgroundChatMessage } from './taskWorkerMessages.ts';

export function handleTaskErrorOutcome(opts: {
  db: DatabaseSync;
  taskRepo: SqliteTaskRepository;
  task: TaskRecord;
  run: TaskRunRecord;
  agent: AgentRecord;
  errorMsg: string;
  safeOutput: string;
  providerId?: ProviderId;
  modelId?: string;
  lastToolName?: string;
  providerErrorCategory?: string;
}): boolean {
  const { db, taskRepo, task, run, agent, safeOutput, providerId, modelId, lastToolName, providerErrorCategory } = opts;
  const safeError = redactObservabilityText(String(opts.errorMsg));
  const outcome = classifyFailureOutcome(safeError);
  const currentTask = taskRepo.getById(task.id);
  const retryable = outcome !== 'BLOCKED' && outcome !== 'CANCELLED' && outcome !== 'INVALID_TOOL_ARGUMENTS' && !Boolean(currentTask?.payload.toolDispatchStarted);
  const backoffMs = Math.min(60_000, 5000 * Math.pow(2, Math.max(0, task.attempt - 1)));
  const failingPhase = currentTask?.phase;
  const updated = taskRepo.failRun(task.id, run.id, safeError, retryable, backoffMs, safeOutput, providerId, modelId);
  if (!updated) return false;
  if (updated.status === 'failed') {
    updateBackgroundChatMessage(db, updated, { content: safeOutput ? `${safeOutput}\n\n${safeError}` : safeError, provider: providerId, modelId, status: 'error', error: true });
  }
  emitTaskFailure({ task: updated, runId: run.id, error: safeError, provider: providerId, modelId, failingPhase, failingTool: lastToolName, errorCategory: providerErrorCategory });
  if (updated.status === 'retry_wait') {
    emitTaskEvent({ type: 'task.retry_scheduled', taskId: task.id, agentId: task.agentId, runId: run.id, retryAttempt: updated.attempt + 1, availableAt: updated.availableAt, safeErrorMessage: safeError });
  }
  emitTaskEvent({ type: 'agent.failed', agentId: task.agentId, taskId: task.id, runId: run.id, state: 'FAILED', provider: providerId, modelId });
  if (updated.status === 'failed' && updated.planId && updated.parentTaskId && !killSwitch.isStopped()) {
    recoverFailedChildTask(db, updated.id);
    evaluatePlanStatus(db, updated.planId);
    evaluateGoalsForPlan(db, updated.planId);
  }
  const { notification, created } = new SqliteProactiveRepository(db).createNotification({
    dedupeKey: `task:${task.id}:failed:${run.id}`, severity: 'error', title: `${agent.name} task failed`, body: safeError.slice(0, 220), agentId: task.agentId, taskId: task.id,
  });
  if (created) emitTaskEvent({ type: 'notification.created', notification });
  return true;
}

export function handleTaskTruncatedOutcome(opts: {
  taskRepo: SqliteTaskRepository;
  task: TaskRecord;
  run: TaskRunRecord;
  finishReason?: string;
  outputLength: number;
  safeOutput: string;
  providerId?: ProviderId;
  modelId?: string;
  lastToolName?: string;
}): boolean {
  const { taskRepo, task, run, finishReason, outputLength, safeOutput, providerId, modelId, lastToolName } = opts;
  const incompleteMsg = `Output incomplete (${finishReason ?? 'length'}). Partial output preserved (${outputLength} chars).`;
  const failingPhase = taskRepo.getById(task.id)?.phase;
  const updated = taskRepo.failRun(task.id, run.id, incompleteMsg, false, 5000, safeOutput, providerId, modelId);
  if (!updated) return false;
  emitTaskFailure({ task: updated, runId: run.id, error: incompleteMsg, provider: providerId, modelId, failingPhase, failingTool: lastToolName });
  emitTaskEvent({ type: 'agent.failed', agentId: task.agentId, taskId: task.id, runId: run.id, state: 'FAILED', provider: providerId, modelId });
  return true;
}

export function handleTaskCompletedOutcome(opts: {
  db: DatabaseSync;
  taskRepo: SqliteTaskRepository;
  msgRepo: SqliteAgentMessageRepository;
  task: TaskRecord;
  run: TaskRunRecord;
  agent: AgentRecord;
  safeOutput: string;
  providerId?: ProviderId;
  modelId?: string;
  computerStageSummary?: WorkflowStageAggregation;
}): boolean {
  const { db, taskRepo, msgRepo, task, run, agent, safeOutput, providerId, modelId, computerStageSummary } = opts;
  const completed = taskRepo.completeRun(task.id, run.id, safeOutput, providerId, modelId);
  if (!completed) return false;
  updateBackgroundChatMessage(db, completed, { content: safeOutput, provider: providerId, modelId, status: 'completed', error: false });
  emitTaskEvent({ type: 'task.verification_started', taskId: task.id, agentId: task.agentId, runId: run.id, status: 'RUNNING' });
  const verification = verifyTaskResult(db, completed, run, safeOutput);
  const partialOutcome = computerStageSummary?.outcome === 'PARTIALLY_COMPLETED';
  const effectiveVerified = partialOutcome ? false : verification.verified;
  if (partialOutcome && verification.verified) taskRepo.markVerified(task.id, false);
  const verificationSummary = partialOutcome
    ? `PARTIALLY_COMPLETED — ${computerStageSummary?.incompleteReasons.join(' ') || verification.summary}`
    : verification.summary;
  emitTaskEvent({
    type: 'task.verification_completed', taskId: task.id, agentId: task.agentId, runId: run.id,
    status: effectiveVerified ? 'PASSED' : 'UNVERIFIED', summary: redactObservabilityText(verificationSummary),
  });
  if (completed.agentId !== ORCHESTRATOR_ID && safeOutput.trim()) {
    try {
      msgRepo.sendMessage({
        fromAgentId: completed.agentId, toAgentId: ORCHESTRATOR_ID,
        messageType: effectiveVerified ? 'result' : 'progress',
        content: `[${effectiveVerified ? 'VERIFIED' : 'UNVERIFIED'}] ${safeOutput.trim().slice(0, 5000)}`,
        taskId: completed.id, correlationId: completed.planId ?? completed.id,
      });
    } catch { /* Best-effort peer result handoff */ }
  }
  emitTaskEvent({ type: 'task.completed', task: { ...completed, verified: effectiveVerified }, runId: run.id });
  emitTaskEvent({ type: 'agent.completed', agentId: task.agentId, taskId: task.id, runId: run.id, state: 'COMPLETED', provider: providerId, modelId });
  if (completed.planId) { evaluatePlanStatus(db, completed.planId); evaluateGoalsForPlan(db, completed.planId); }
  const { notification, created } = new SqliteProactiveRepository(db).createNotification({
    dedupeKey: `task:${task.id}:completed`, severity: effectiveVerified ? 'success' : 'warning',
    title: `${agent.name} ${effectiveVerified ? 'completed & verified' : partialOutcome ? 'partially completed (unverified)' : 'completed (unverified)'}`,
    body: safeOutput.trim().slice(0, 220) || task.prompt.slice(0, 220), agentId: task.agentId, taskId: task.id,
  });
  if (created) emitTaskEvent({ type: 'notification.created', notification });
  return true;
}


