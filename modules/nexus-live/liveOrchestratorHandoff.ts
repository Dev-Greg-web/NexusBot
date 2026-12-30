import { getDatabase } from '../../shared/database/db/connection.ts';
import type { TaskArtifactRecord, TaskRecord } from '../tasks/taskInterfaces.ts';
import { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';
import { taskResourceCoordinator, type TaskResourceCoordinator } from '../tasks/taskResourceCoordinator.ts';
import type { LiveSessionManager } from './liveSessionManager.ts';

export interface HandoffToOrchestratorInput {
  prompt: string;
  agentId?: string;
  sessionManager: LiveSessionManager;
  taskRepo?: SqliteTaskRepository;
  idempotencyKey?: string;
}

export interface HandoffToOrchestratorResult {
  task: TaskRecord;
  created: boolean;
  releasedDesktop: boolean;
  liveRemainsActive: boolean;
}

function resolveHandoffAgentId(requestedId: string | undefined, fallbackId: string | undefined): string {
  const candidates = [requestedId?.trim(), fallbackId?.trim()].filter((x): x is string => Boolean(x));
  try {
    const db = getDatabase();
    for (const id of candidates) {
      const row = db.prepare('SELECT id FROM agents WHERE id = ? LIMIT 1').get(id) as { id?: string } | undefined;
      if (row?.id) return row.id;
    }
    const orch = db
      .prepare("SELECT id FROM agents WHERE LOWER(role) = 'orchestrator' OR LOWER(id) LIKE '%orchestrator%' OR LOWER(name) LIKE '%orchestrator%' LIMIT 1")
      .get() as { id?: string } | undefined;
    if (orch?.id) return orch.id;
    const first = db
      .prepare('SELECT id FROM agents ORDER BY is_system DESC, created_at ASC LIMIT 1')
      .get() as { id?: string } | undefined;
    if (first?.id) return first.id;
  } catch {
    // Fallback if schema differs or unit test mocks repo
  }
  return candidates[0] || 'orchestrator';
}

export function handoffLiveToOrchestrator(
  input: HandoffToOrchestratorInput,
): HandoffToOrchestratorResult {
  const prompt = input.prompt.trim();
  if (!prompt) {
    throw new Error('Treść zadania do przekazania (handoff) nie może być pusta.');
  }

  const repo = input.taskRepo ?? new SqliteTaskRepository(getDatabase());
  const snapshot = input.sessionManager.getSnapshot();
  const recentTranscript = input.sessionManager.getTranscript(12).map((t) => ({
    role: t.role,
    source: t.source,
    text: t.text,
    timestamp: t.timestamp,
  }));

  // Release Live's desktop lock so the orchestrator task worker can operate GUI safely.
  const releasedDesktop = input.sessionManager.releaseDesktopForHandoff();

  const agentId = resolveHandoffAgentId(input.agentId, snapshot.config.agentId);
  const { task, created } = repo.enqueue({
    agentId,
    prompt,
    idempotencyKey: input.idempotencyKey,
    selectionReason: 'live_handoff',
    payload: {
      source: 'live_mode',
      liveSessionId: snapshot.sessionId,
      liveActiveProvider: snapshot.activeProvider,
      liveActiveModel: snapshot.activeModel,
      liveVisionMode: snapshot.config.visionMode,
      liveTranscriptExcerpt: recentTranscript,
      requiresDesktop: true,
    },
  });

  input.sessionManager.setActiveHandoffTaskId(task.id);
  input.sessionManager.addTranscript({
    role: 'system',
    source: 'handoff',
    text: `Przekazano zadanie do Orchestratora: ${task.id}`,
    final: true,
  });

  // Live stays conversational (does NOT stop or switch to ENDED).
  const liveRemainsActive = input.sessionManager.getSnapshot().state === 'ACTIVE';

  return {
    task,
    created,
    releasedDesktop,
    liveRemainsActive,
  };
}

export interface AttachTaskToLiveInput {
  taskId: string;
  sessionManager: LiveSessionManager;
  acknowledgeReadOnly?: boolean;
  taskRepo?: SqliteTaskRepository;
  resources?: TaskResourceCoordinator;
}

export type AttachTaskToLiveResult =
  | {
      ok: true;
      mode: 'interactive' | 'read_only';
      task: TaskRecord;
      artifacts: TaskArtifactRecord[];
      summary: string;
    }
  | {
      ok: false;
      code: 'TASK_NOT_FOUND' | 'DESKTOP_BUSY';
      message: string;
    };

export function attachTaskToLive(input: AttachTaskToLiveInput): AttachTaskToLiveResult {
  const repo = input.taskRepo ?? new SqliteTaskRepository(getDatabase());
  const resources = input.resources ?? taskResourceCoordinator;

  const task = repo.getById(input.taskId);
  if (!task) {
    return {
      ok: false,
      code: 'TASK_NOT_FOUND',
      message: `Nie znaleziono zadania "${input.taskId}".`,
    };
  }

  const desktopHeld = resources.isResourceHeld('desktop');
  if (desktopHeld && !input.acknowledgeReadOnly) {
    return {
      ok: false,
      code: 'DESKTOP_BUSY',
      message:
        'Pulpit jest aktualnie zajęty przez aktywne zadanie. Potwierdź tryb tylko do odczytu (acknowledgeReadOnly), aby podłączyć podsumowanie w Live.',
    };
  }

  const artifacts = repo.listArtifacts(task.id);
  const mode: 'interactive' | 'read_only' = desktopHeld ? 'read_only' : 'interactive';
  const summary = [
    `Zadanie: ${task.id} (${task.status})`,
    `Agent: ${task.agentId}`,
    `Cel: ${task.prompt.slice(0, 300)}`,
    artifacts.length > 0 ? `Artefakty: ${artifacts.map((a) => a.name).join(', ')}` : 'Artefakty: brak',
    `Tryb Live: ${mode === 'read_only' ? 'tylko do odczytu (bez kontroli pulpitu)' : 'interaktywny'}`,
  ].join(' | ');

  input.sessionManager.setActiveHandoffTaskId(task.id);
  input.sessionManager.addTranscript({
    role: 'system',
    source: 'handoff',
    text: summary,
    final: true,
  });

  return {
    ok: true,
    mode,
    task,
    artifacts,
    summary,
  };
}
