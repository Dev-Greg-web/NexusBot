import { getRuntimeConfig } from '../config/runtimeMode.ts';
import { getDatabase } from '../database/db/connection.ts';
import {
  SqliteActivityRepository,
  type ActivityEventRecord,
  type AgentActivityState,
  type CompanionSettings,
} from '../database/repositories/activityRepo.ts';
import type { NotificationRecord } from '../database/repositories/proactiveInterfaces.ts';
import type { TaskExecutionPhase, TaskRecord, TaskRunRecord } from '../../modules/tasks/taskInterfaces.ts';
import { isRunTerminal, markRunTerminal } from './activityWatchdog.ts';
import type { ComputerOverlayEvent } from './eventHubOverlayTypes.ts';
import type { GeminiWorkflowGuideEvent } from './geminiGuideEvent.ts';
import type { WorkflowStreamEvent } from './workflowStreamTypes.ts';
export type { ComputerOverlayAction, ComputerOverlayState, ComputerOverlayEvent } from './eventHubOverlayTypes.ts';
export type { GeminiWorkflowGuideEvent, GeminiGuideState, GeminiGuideActionType } from './geminiGuideEvent.ts';
export type { WorkflowStreamEvent } from './workflowStreamTypes.ts';

export type NexusStreamEvent =
  | { type: 'task.created'; task: TaskRecord }
  | { type: 'task.started'; task: TaskRecord; run: TaskRunRecord }
  | { type: 'task.completed'; task: TaskRecord; runId: string }
  | { type: 'task.failed'; task: TaskRecord; runId: string; error: string; errorCode?: string; safeErrorMessage?: string; failingPhase?: string; failingTool?: string; provider?: string; modelId?: string; executionId?: string; retryAttempt?: number; sideEffectState?: 'none' | 'possible' }
  | { type: 'task.cancelled'; task: TaskRecord; reason?: string; executionId?: string }
  | { type: 'task.phase'; taskId: string; agentId: string; runId?: string; phase: TaskExecutionPhase }
  | { type: 'task.progress'; taskId: string; agentId: string; runId?: string; phase?: string; stage?: 'waiting_for_tool' | 'analyzing_result' | 'planning_next_step' | 'plan_changed'; summary: string; currentAction?: string; lastAction?: string; nextAction?: string; stepNumber?: number; completedSteps?: number }
  | { type: 'task.retry_scheduled'; taskId: string; agentId: string; runId: string; retryAttempt: number; availableAt: number; safeErrorMessage: string }
  | { type: 'task.agent_delegated'; taskId: string; childTaskId: string; parentTaskId: string; agentId: string; parentAgentId?: string; assignedTask: string }
  | { type: 'task.provider_attempt'; taskId: string; agentId: string; runId: string; executionId: string; status: 'started' | 'completed' | 'failed'; provider: string; modelId: string; attempt: number; startTime: string; endTime?: string; durationMs?: number; finishReason?: string; errorCategory?: string; httpStatus?: number; safeErrorMessage?: string }
  | { type: 'task.provider_fallback'; taskId: string; agentId: string; runId: string; fromModel: string; toModel: string; provider: string; reason: string }
  | { type: 'task.tool_started' | 'task.tool_completed' | 'task.tool_failed'; taskId: string; agentId: string; runId: string; executionId: string; toolName: string; status: string; summary: string; durationMs?: number; safeErrorMessage?: string; sideEffectState?: 'none' | 'possible' }
  | { type: 'task.artifact_created'; taskId: string; agentId: string; runId: string; artifactId: string; toolName: string; name: string; uri: string; sizeBytes?: number; verificationStatus?: string }
  | { type: 'task.verification_started' | 'task.verification_completed'; taskId: string; agentId: string; runId: string; status?: string; summary?: string }
  | { type: 'task.emergency_stop'; taskId: string; agentId?: string; reason: string; timestamp: string; sideEffectState: 'possible' }
  | { type: 'task.recovered'; count: number }
  | { type: 'proactive.event_ingested'; eventId: string; eventType: string; source: string }
  | { type: 'proactive.trigger_fired'; triggerId: string; eventId: string; agentId: string; taskId: string }
  | { type: 'schedule.fired'; scheduleId: string; triggerId: string; dedupeKey: string; nextRunAt: string }
  | { type: 'notification.created'; notification: NotificationRecord } | { type: 'notification.read'; id: string }
  | { type: 'approval.requested' | 'approval.resolved'; approval: Record<string, unknown> }
  | { type: 'companion.settings.updated'; settings: CompanionSettings }
  | { type: 'memory.updated'; totalChars: number; count: number }
  | { type: 'orchestration.plan_created'; planId: string; rootTaskId?: string; status: string }
  | { type: 'orchestration.plan_updated'; planId: string; status: string }
  | { type: 'goal.created'; planId: string; status: string }
  | { type: 'goal.updated'; planId?: string; status: string }
  | { type: 'agent.message'; messageId: string; fromAgentId: string; toAgentId: string; messageType: string; taskId?: string }
  | {
      type:
        | 'delegation.requested'
        | 'delegation.dispatched'
        | 'delegation.started'
        | 'delegation.completed'
        | 'delegation.failed';
      delegationId: string;
      fromAgentId: string;
      targetAgentId: string;
      agentId: string;
      taskId?: string;
      runId?: string;
      taskSummary: string;
      outcome?: string;
      error?: string;
      durationMs?: number;
      attempt?: number;
    }
  | { type: 'computer.status'; status: Record<string, unknown> | object }
  | { type: 'computer.ai_mouse'; active: boolean }
  | { type: 'computer.screenshot'; capturedAt: string; width?: number; height?: number; activeWindow?: string }
  | { type: 'computer.action'; agentId: string; agentName: string; toolName: string; status: string; verified: boolean }
  | { type: 'computer.approval_needed'; approval: Record<string, unknown> | object }
  | { type: 'computer.emergency_stop'; active: boolean; reason: string }
  | { type: 'computer.control.requested'; request: { id: string; taskId: string; executionId: string; agentId: string; agentName: string; toolName: string; operationSummary: string; windowName: string | null; scope?: 'single' | 'task'; createdAt: string; expiresAt: string; status: 'pending'; deferred?: boolean } }
  | { type: 'computer.control.decision'; requestId: string; taskId: string; executionId: string; decision: string }
  | { type: 'browser.session_started' | 'browser.session_stopped'; port: number; userDataDir: string; pid?: number | null }
  | { type: 'browser.auth_required' | 'browser.auth_resumed'; taskId: string; targetId: string; url: string; kind: string; reason?: string }
  | { type: 'voice.session_started' | 'voice.interrupted'; sessionId: string; taskId?: string; reason?: string }
  | { type: 'voice.transcript'; sessionId: string; text: string; final: boolean; taskId?: string }
  | { type: 'live.session_state'; sessionId: string | null; state: string; activeProvider?: string | null; activeModel?: string | null; estimatedSpendUsd?: number }
  | { type: 'live.transcript'; sessionId: string; role: string; text: string; final: boolean }
  | { type: 'live.annotation'; annotation: Record<string, unknown> }
  | { type: 'live.annotations_clear' }
  | { type: 'live.handoff'; sessionId: string; taskId: string; releasedDesktop: boolean }
  | { type: 'desktop.control_requested' | 'desktop.control_approved' | 'desktop.control_acquired' | 'desktop.control_reclaimed' | 'desktop.control_released' | 'desktop.control_later' | 'desktop.control_deny' | 'desktop.control_expired' | 'desktop.control_cancelled'; taskId: string; runId: string; agentId: string; toolName: string; operationSummary: string; status: string; sideEffectState: 'none' }
  | ComputerOverlayEvent | WorkflowStreamEvent | GeminiWorkflowGuideEvent
  | {
      type:
        | 'agent.started'
        | 'agent.thinking'
        | 'agent.working'
        | 'agent.tool_started'
        | 'agent.tool_completed'
        | 'agent.waiting'
        | 'agent.completed'
        | 'agent.failed'
        | 'agent.idle'
        | 'agent.paused'
        | 'agent.needs_approval';
      agentId: string;
      taskId?: string;
      runId?: string;
      state: AgentActivityState;
      step?: string;
      provider?: string;
      modelId?: string;
    };

export type PersistedStreamEvent = ActivityEventRecord;
type Listener = (event: PersistedStreamEvent) => void;

const listeners = new Set<Listener>();

function sanitizeEventText(value: string): string {
  return value
    .replace(/(api[_-]?key|token|password|secret)(\s*[=:]\s*['"]?)[^\s,'"}]+/gi, '$1$2[REDACTED]')
    .replace(/\b(sk-[a-zA-Z0-9_-]{8,}|AIza[0-9A-Za-z_-]{8,}|Bearer\s+[a-zA-Z0-9._-]{12,})\b/g, '[REDACTED]');
}

const MAX_SANITIZE_DEPTH = 12;

function sanitizeEventValue(value: unknown, seen = new WeakSet<object>(), depth = 0): unknown {
  if (typeof value === 'string') return sanitizeEventText(value);
  if (depth > MAX_SANITIZE_DEPTH) return '[MaxDepth]';
  if (value && typeof value === 'object') {
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    try {
      if (Array.isArray(value)) return value.map((item) => sanitizeEventValue(item, seen, depth + 1));
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [
        key,
        /api.?key|password|secret|authorization|access.?token/i.test(key)
          ? '[REDACTED]'
          : sanitizeEventValue(item, seen, depth + 1),
      ]));
    } finally {
      seen.delete(value);
    }
  }
  return value;
}

function safeTaskSnapshot(task: TaskRecord) {
  return {
    id: task.id, agentId: task.agentId, parentTaskId: task.parentTaskId, planId: task.planId,
    status: task.status, phase: task.phase, priority: task.priority, attempt: task.attempt,
    maxAttempts: task.maxAttempts, availableAt: task.availableAt, createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function persistencePayload(event: NexusStreamEvent): Record<string, unknown> {
  if ('task' in event) {
    const task = safeTaskSnapshot(event.task);
    if (event.type === 'task.started') {
      const { run } = event;
      return { type: event.type, task, run: { id: run.id, taskId: run.taskId, agentId: run.agentId, status: run.status, startedAt: run.startedAt } };
    }
    if (event.type === 'task.completed') return { type: event.type, task, runId: event.runId };
    if (event.type === 'task.failed') {
      return {
        type: event.type, task, runId: event.runId, error: event.error, errorCode: event.errorCode,
        safeErrorMessage: event.safeErrorMessage, failingPhase: event.failingPhase, failingTool: event.failingTool,
        provider: event.provider, modelId: event.modelId, executionId: event.executionId,
        retryAttempt: event.retryAttempt, sideEffectState: event.sideEffectState,
      };
    }
    if (event.type === 'task.cancelled') return { type: event.type, task, reason: event.reason, executionId: event.executionId };
    return { type: event.type, task };
  }
  return event as unknown as Record<string, unknown>;
}

function extractMeta(event: NexusStreamEvent): {
  agentId?: string; taskId?: string; runId?: string; state?: AgentActivityState;
} {
  if (event.type === 'live.session_state' || event.type === 'live.transcript' || event.type === 'live.annotation' || event.type === 'live.annotations_clear') {
    return {};
  }
  if (event.type === 'computer.overlay') { return { agentId: event.agentId }; }
  if (event.type.startsWith('workflow.node.')) { return { agentId: 'workflow-engine', runId: (event as WorkflowStreamEvent).runId }; }
  if (event.type === 'task.phase') {
    return { agentId: event.agentId, taskId: event.taskId, runId: event.runId };
  }
  if (event.type === 'proactive.trigger_fired') {
    return { agentId: event.agentId, taskId: event.taskId };
  }
  if (
    event.type === 'delegation.requested' ||
    event.type === 'delegation.dispatched' ||
    event.type === 'delegation.started' ||
    event.type === 'delegation.completed' ||
    event.type === 'delegation.failed'
  ) {
    return {
      agentId: event.agentId,
      taskId: event.taskId,
      runId: event.runId,
    };
  }
  if ('taskId' in event) {
    return {
      agentId: 'agentId' in event ? event.agentId : undefined,
      taskId: event.taskId,
      runId: 'runId' in event ? event.runId : undefined,
    };
  }
  if (event.type === 'gemini_workflow_guide') {
    return { agentId: 'gemini-studio', taskId: event.projectId };
  }
  if ('state' in event) {
    return { agentId: event.agentId, taskId: event.taskId, runId: event.runId, state: event.state };
  }
  if ('task' in event) {
    const stateMap: Record<string, AgentActivityState> = {
      'task.created': 'WAITING',
      'task.started': 'THINKING',
      'task.completed': 'COMPLETED',
      'task.failed': 'FAILED',
      'task.cancelled': 'IDLE',
    };
    return {
      agentId: event.task.agentId,
      taskId: event.task.id,
      runId: 'run' in event ? event.run.id : 'runId' in event ? event.runId : undefined,
      state: stateMap[event.type],
    };
  }
  return {};
}

const ACTIVE_LIFECYCLE_STATES = new Set<AgentActivityState>([
  'THINKING', 'WORKING', 'WAITING', 'NEEDS_APPROVAL',
]);

export function emitTaskEvent(event: NexusStreamEvent): PersistedStreamEvent {
  const safeEvent = sanitizeEventValue(event) as NexusStreamEvent;
  const meta = extractMeta(safeEvent);
  // Prevent stale active-state events from resurrecting an already terminated runId
  if (meta.runId && meta.state && ACTIVE_LIFECYCLE_STATES.has(meta.state) && isRunTerminal(meta.runId)) {
    return {
      seq: -1,
      id: `dropped-${Date.now()}`,
      type: safeEvent.type,
      agentId: meta.agentId,
      taskId: meta.taskId,
      runId: meta.runId,
      state: meta.state,
      payload: { droppedStale: true },
      createdAt: new Date().toISOString(),
    };
  }
  if (meta.runId && (meta.state === 'COMPLETED' || meta.state === 'FAILED')) {
    markRunTerminal(meta.runId, meta.state);
  }
  if (getRuntimeConfig().isCloud || getRuntimeConfig().usePostgres) {
    const transient: PersistedStreamEvent = {
      seq: -1, id: `cld-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: safeEvent.type, agentId: meta.agentId, taskId: meta.taskId, runId: meta.runId, state: meta.state,
      payload: sanitizeEventValue(persistencePayload(safeEvent)) as Record<string, unknown>,
      createdAt: new Date().toISOString(),
    };
    for (const listener of listeners) { try { listener(transient); } catch { /* ignore */ } }
    return transient;
  }
  const persisted = new SqliteActivityRepository(getDatabase()).recordEvent({
    type: safeEvent.type,
    agentId: meta.agentId,
    taskId: meta.taskId,
    runId: meta.runId,
    state: meta.state,
    payload: sanitizeEventValue(persistencePayload(safeEvent)) as Record<string, unknown>,
  });
  for (const listener of listeners) {
    try {
      listener(persisted);
    } catch {
      // Never let a disconnected SSE subscriber break the runtime loop
    }
  }
  return persisted;
}

/**
 * Broadcast a high-frequency transient event (e.g. real-time desktop overlay
 * cursor/click telemetry) to live SSE listeners without writing to SQLite or
 * crowding out durable activity history.
 */
export function emitTransientEvent(event: NexusStreamEvent): void {
  const id = `ov-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const meta = extractMeta(event);
  const transient: PersistedStreamEvent = {
    seq: -1,
    id,
    type: event.type,
    agentId: meta.agentId,
    taskId: meta.taskId,
    runId: meta.runId,
    state: meta.state,
    payload: sanitizeEventValue(event) as Record<string, unknown>,
    createdAt: new Date().toISOString(),
  };
  for (const listener of listeners) {
    try {
      listener(transient);
    } catch {
      // Never let a disconnected SSE subscriber break the runtime loop
    }
  }
}

export function subscribeTaskEvents(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

