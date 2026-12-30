import { getDatabase } from '../../shared/database/db/connection.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { SqliteAgentMessageRepository } from '../../shared/database/repositories/sqliteAgentMessageRepo.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteProactiveRepository } from '../../shared/database/repositories/sqliteProactiveRepo.ts';
import { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';
import { listRegistryEntries } from '../agents/agentRegistry.ts';
import { emitTaskEvent, subscribeTaskEvents, type PersistedStreamEvent } from '../../shared/event-hub/eventHub.ts';
import { evaluatePlanStatus, recoverFailedChildTask } from '../orchestrator/orchestrationEngine.ts';
import { ORCHESTRATOR_ID } from '../orchestrator/systemOrchestrator.ts';

const RATE_WINDOW_MS = 60_000;
const MAX_REPORTS_PER_WINDOW = 6;
const agentReportTimestamps = new Map<string, number[]>();
let unsubscribe: (() => void) | null = null;

function canEmitProactiveReport(agentId: string, dedupeKey: string): boolean {
  const db = getDatabase();
  try {
    const existing = db
      .prepare('SELECT event_key FROM proactive_coordinator_dedupe WHERE event_key = ?')
      .get(dedupeKey);
    if (existing) return false;
  } catch {
    // Table may not exist in minimal unit tests
  }

  const now = Date.now();
  const recent = (agentReportTimestamps.get(agentId) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= MAX_REPORTS_PER_WINDOW) return false;
  recent.push(now);
  agentReportTimestamps.set(agentId, recent);

  try {
    db.prepare('INSERT OR IGNORE INTO proactive_coordinator_dedupe (event_key, created_at) VALUES (?, ?)').run(
      dedupeKey,
      new Date(now).toISOString(),
    );
  } catch {
    // Best effort persistence
  }
  return true;
}

export function handleProactiveCoordinationEvent(evt: PersistedStreamEvent): void {
  if (evt.type !== 'task.completed' && evt.type !== 'task.failed' && evt.type !== 'task.cancelled') return;
  const db = getDatabase();
  const taskId = evt.taskId;
  if (!taskId) return;

  const taskRepo = new SqliteTaskRepository(db);
  const task = taskRepo.getById(taskId);
  if (!task) return;
  if (task.planId) evaluatePlanStatus(db, task.planId);

  if (evt.type === 'task.cancelled' || killSwitch.isStopped()) return;

  const agentRepo = new SqliteAgentRepository(db);
  const orchestrator = agentRepo.getById(ORCHESTRATOR_ID);
  if (!orchestrator) return;

  const msgRepo = new SqliteAgentMessageRepository(db);
  const proactiveRepo = new SqliteProactiveRepository(db);

  if (evt.type === 'task.failed' && task.agentId !== ORCHESTRATOR_ID) {
    const dedupe = `proactive:fail:${task.id}`;
    if (!canEmitProactiveReport(task.agentId, dedupe)) return;
    const errText = task.lastError || 'Task failed without details.';
    let recoveredTaskId: string | undefined;
    if (task.planId && task.parentTaskId) {
      try {
        const recovery = recoverFailedChildTask(db, task.id);
        if (recovery) recoveredTaskId = recovery.id;
      } catch { /* ignore */ }
    }
    try {
      msgRepo.sendMessage({
        fromAgentId: task.agentId,
        toAgentId: ORCHESTRATOR_ID,
        messageType: 'error',
        content: recoveredTaskId
          ? `Proactive failure report for task "${task.prompt.slice(0, 80)}": ${errText.slice(0, 220)}. Auto-recovery task enqueued: ${recoveredTaskId}.`
          : `Proactive failure report for task "${task.prompt.slice(0, 80)}": ${errText.slice(0, 260)}`,
        taskId: task.id,
        correlationId: task.planId ?? task.id,
      });
      const { notification, created } = proactiveRepo.createNotification({
        dedupeKey: dedupe,
        severity: 'warning',
        title: recoveredTaskId ? 'Proactive alert: subtask failed (recovery queued)' : 'Proactive alert: subtask failed',
        body: `Agent ${task.agentId} reported failure — ${recoveredTaskId ? `reassigned to ${recoveredTaskId}` : 'Orchestrator review recommended'}.`,
        agentId: ORCHESTRATOR_ID,
        taskId: task.id,
      });
      if (created) emitTaskEvent({ type: 'notification.created', notification });
    } catch { /* ignore */ }
    return;
  }

  if (evt.type === 'task.completed' && task.agentId !== ORCHESTRATOR_ID) {
    const sourceAgent = agentRepo.getById(task.agentId);
    if (!sourceAgent || sourceAgent.category !== 'Coding') return;
    if (task.payload?.isQaVerification) return; // Prevent QA self-loop
    const qaSpecialist = listRegistryEntries(db).find(
      (e) =>
        !e.isSystem &&
        e.id !== task.agentId &&
        e.proactive &&
        e.availability === 'available' &&
        /qa|test|veritas|quality/i.test(`${e.name} ${e.description} ${e.capabilities.join(' ')}`),
    );
    if (!qaSpecialist) return;
    const dedupe = `proactive:qa:${task.id}`;
    if (!canEmitProactiveReport(qaSpecialist.id, dedupe)) return;
    try {
      msgRepo.sendMessage({
        fromAgentId: qaSpecialist.id,
        toAgentId: ORCHESTRATOR_ID,
        messageType: 'collaboration',
        content: `Proactive handoff: "${sourceAgent.name}" completed coding task "${task.prompt.slice(0, 70)}". Triggering QA verification check.`,
        taskId: task.id,
        correlationId: task.planId ?? task.id,
      });
      // Enqueue authorized QA verification follow-up task linked by correlation
      taskRepo.enqueue({
        idempotencyKey: `proactive-qa-${task.id}`,
        agentId: qaSpecialist.id,
        planId: task.planId,
        prompt: `Review and verify the completed coding task "${task.prompt.slice(0, 140)}" from ${sourceAgent.name}. Report any defects or confirm quality.`,
        priority: 3,
        payload: { isQaVerification: true, sourceTaskId: task.id, correlationId: task.planId ?? task.id },
      });
    } catch { /* ignore */ }
  }
}

export function startProactiveCoordinator(): void {
  if (unsubscribe) return;
  unsubscribe = subscribeTaskEvents((evt) => {
    try {
      handleProactiveCoordinationEvent(evt);
    } catch {
      // Coordinator must never crash the event hub
    }
  });
}

export function stopProactiveCoordinator(): void {
  if (unsubscribe) {
    unsubscribe();
    unsubscribe = null;
  }
}
