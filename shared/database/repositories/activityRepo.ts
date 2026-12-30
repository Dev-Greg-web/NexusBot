import type { DatabaseSync } from 'node:sqlite';
import { SqliteCompanionSettingsRepository, type CompanionSettings } from './companionSettingsRepo.ts';
export { DEFAULT_COMPANION_SETTINGS } from './companionSettingsRepo.ts';
export type { CompanionSettings, DockProfileSettings } from './companionSettingsRepo.ts';

export type AgentActivityState =
  | 'IDLE'
  | 'THINKING'
  | 'WORKING'
  | 'WAITING'
  | 'COMPLETED'
  | 'FAILED'
  | 'PAUSED'
  | 'NEEDS_APPROVAL';

export interface ActivityEventRecord {
  seq: number;
  id: string;
  type: string;
  agentId?: string;
  taskId?: string;
  runId?: string;
  state?: AgentActivityState;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface AgentActivitySnapshot {
  agentId: string;
  name: string;
  icon: string;
  color: string;
  avatarColor?: string;
  state: AgentActivityState;
  taskId?: string;
  taskTitle?: string;
  step?: string;
  provider?: string;
  modelId?: string;
  startedAt?: string;
  updatedAt: string;
  collaboration: 'solo' | 'collaborating';
  lastError?: string;
}

const MAX_EVENTS = 500;
const STALE_ACTIVITY_MS = 120_000;
const PRUNE_INTERVAL_MS = 5 * 60 * 1000;
const PRUNE_EVERY_N_WRITES = 100;
let lastPruneAtMs = 0;
let writesSincePrune = 0;

let activeRunChecker: ((agentId: string) => boolean) | null = null;

export function setActiveRunChecker(fn: ((agentId: string) => boolean) | null): void {
  activeRunChecker = fn;
}

interface EventRow {
  seq: number;
  id: string;
  type: string;
  agent_id: string | null;
  task_id: string | null;
  run_id: string | null;
  state: AgentActivityState | null;
  payload_json: string;
  created_at: string;
}

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const p = JSON.parse(raw);
    return p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function rowToEvent(r: EventRow): ActivityEventRecord {
  return {
    seq: Number(r.seq),
    id: r.id,
    type: r.type,
    agentId: r.agent_id ?? undefined,
    taskId: r.task_id ?? undefined,
    runId: r.run_id ?? undefined,
    state: r.state ?? undefined,
    payload: parseJsonObject(r.payload_json),
    createdAt: r.created_at,
  };
}

export class SqliteActivityRepository {
  private readonly db: DatabaseSync;
  private readonly companionSettings: SqliteCompanionSettingsRepository;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.companionSettings = new SqliteCompanionSettingsRepository(db);
  }

  recordEvent(input: {
    id?: string;
    type: string;
    agentId?: string;
    taskId?: string;
    runId?: string;
    state?: AgentActivityState;
    payload?: Record<string, unknown>;
    createdAt?: string;
  }): ActivityEventRecord {
    const id = input.id?.trim() || `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const createdAt = input.createdAt ?? new Date().toISOString();
    const payloadJson = JSON.stringify(input.payload ?? {});
    this.db
      .prepare(`
        INSERT OR IGNORE INTO activity_events
          (id, type, agent_id, task_id, run_id, state, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(id, input.type, input.agentId ?? null, input.taskId ?? null, input.runId ?? null, input.state ?? null, payloadJson, createdAt);

    const row = this.db.prepare('SELECT * FROM activity_events WHERE id = ?').get(id) as unknown as EventRow;
    return rowToEvent(row);
  }

  pruneOldEvents(maxGlobal = MAX_EVENTS, taskRetentionDays = 14, force = false): { deletedGlobal: number; deletedTask: number } {
    const now = Date.now();
    writesSincePrune += 1;
    if (!force && writesSincePrune < PRUNE_EVERY_N_WRITES && now - lastPruneAtMs < PRUNE_INTERVAL_MS) {
      return { deletedGlobal: 0, deletedTask: 0 };
    }
    lastPruneAtMs = now;
    writesSincePrune = 0;
    const g = this.db
      .prepare(`DELETE FROM activity_events WHERE task_id IS NULL AND seq NOT IN (SELECT seq FROM activity_events WHERE task_id IS NULL ORDER BY seq DESC LIMIT ?)`)
      .run(maxGlobal);
    const cutoffIso = new Date(now - taskRetentionDays * 86_400_000).toISOString();
    const t = this.db
      .prepare(`DELETE FROM activity_events WHERE task_id IS NOT NULL AND created_at < ? AND task_id NOT IN (SELECT id FROM tasks WHERE status IN ('pending','queued','running','retry_wait'))`)
      .run(cutoffIso);
    return { deletedGlobal: Number(g.changes ?? 0), deletedTask: Number(t.changes ?? 0) };
  }

  listEventsSince(sinceSeq: number, limit = 100): ActivityEventRecord[] {
    const safeLimit = Math.min(200, Math.max(1, Math.round(limit)));
    const rows = this.db
      .prepare('SELECT * FROM activity_events WHERE seq > ? ORDER BY seq ASC LIMIT ?')
      .all(Math.max(0, Math.floor(sinceSeq)), safeLimit) as unknown as EventRow[];
    return rows.map(rowToEvent);
  }

  listTaskEvents(taskId: string, afterSeq = 0, limit = 200): ActivityEventRecord[] {
    const safeLimit = Math.min(500, Math.max(1, Math.round(limit)));
    const rows = this.db
      .prepare(`WITH RECURSIVE task_tree(id) AS (
        SELECT ? UNION SELECT tasks.id FROM tasks JOIN task_tree ON tasks.parent_task_id = task_tree.id
      ) SELECT * FROM activity_events WHERE task_id IN (SELECT id FROM task_tree) AND seq > ? ORDER BY seq ASC LIMIT ?`)
      .all(taskId, Math.max(0, Math.floor(afterSeq)), safeLimit) as unknown as EventRow[];
    return rows.map(rowToEvent);
  }

  getLatestSeq(): number {
    const row = this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS s FROM activity_events').get() as { s: number } | undefined;
    return Number(row?.s ?? 0);
  }

  getSnapshot(options?: { hasActiveRun?: (agentId: string) => boolean }): { latestSeq: number; agents: AgentActivitySnapshot[] } {
    const checkActiveRun = options?.hasActiveRun ?? activeRunChecker;
    const agents = this.db
      .prepare('SELECT id, name, icon, color, avatar_color, status, updated_at FROM agents ORDER BY pinned DESC, updated_at DESC')
      .all() as unknown as { id: string; name: string; icon: string; color: string; avatar_color: string | null; status: string; updated_at: string }[];

    const taskRows = this.db
      .prepare(`
        WITH ranked AS (
          SELECT t.id, t.agent_id, t.status, t.prompt, t.last_error, t.parent_task_id, t.created_at, t.updated_at,
                 r.provider_id, r.model_id, r.started_at,
                 ROW_NUMBER() OVER (
                   PARTITION BY t.agent_id
                   ORDER BY (CASE WHEN t.status = 'running' THEN 0 WHEN t.status IN ('queued','retry_wait') THEN 1 ELSE 2 END),
                            t.updated_at DESC, r.started_at DESC
                 ) AS rn
          FROM tasks t
          LEFT JOIN task_runs r ON r.task_id = t.id
        )
        SELECT id, agent_id, status, prompt, last_error, parent_task_id, created_at, updated_at, provider_id, model_id, started_at
        FROM ranked WHERE rn = 1
      `)
      .all() as unknown as Array<{
        id: string; agent_id: string; status: string; prompt: string; last_error: string | null;
        parent_task_id: string | null; created_at: string; updated_at: string;
        provider_id: string | null; model_id: string | null; started_at: string | null;
      }>;
    const latestTaskByAgent = new Map(taskRows.map((r) => [r.agent_id, r]));

    const evtRows = this.db
      .prepare(`
        WITH latest AS (
          SELECT agent_id, MAX(seq) AS max_seq
          FROM activity_events
          WHERE agent_id IS NOT NULL AND state IS NOT NULL
          GROUP BY agent_id
        )
        SELECT ae.agent_id, ae.state, ae.payload_json, ae.created_at
        FROM activity_events ae
        JOIN latest l ON ae.seq = l.max_seq
      `)
      .all() as unknown as Array<{ agent_id: string; state: AgentActivityState; payload_json: string; created_at: string }>;
    const latestEvtByAgent = new Map(evtRows.map((r) => [r.agent_id, r]));

    const snapshots: AgentActivitySnapshot[] = agents.map((a) => {
      const task = latestTaskByAgent.get(a.id);
      const latestEvt = latestEvtByAgent.get(a.id);

      const evtIsNewer = Boolean(latestEvt && (!task || latestEvt.created_at >= task.updated_at));
      const evtAgeMs = latestEvt ? Date.now() - Date.parse(latestEvt.created_at) : Number.POSITIVE_INFINITY;
      const evtIsStale = Number.isFinite(evtAgeMs) && evtAgeMs > STALE_ACTIVITY_MS;
      const taskAgeMs = task ? Date.now() - Date.parse(task.updated_at) : Number.POSITIVE_INFINITY;
      const taskIsStale = Number.isFinite(taskAgeMs) && taskAgeMs > STALE_ACTIVITY_MS;
      const isAgentRunActive = Boolean(checkActiveRun?.(a.id));
      let state: AgentActivityState = a.status === 'Paused' ? 'PAUSED' : 'IDLE';
      let step: string | undefined;
      if (evtIsNewer && latestEvt && latestEvt.state === 'IDLE') {
        state = isAgentRunActive ? 'WORKING' : (a.status === 'Paused' ? 'PAUSED' : 'IDLE');
      } else if (evtIsNewer && latestEvt && (latestEvt.state === 'WORKING' || latestEvt.state === 'THINKING' || latestEvt.state === 'WAITING' || latestEvt.state === 'NEEDS_APPROVAL')) {
        if (evtIsStale && !isAgentRunActive) {
          state = a.status === 'Paused' ? 'PAUSED' : 'IDLE';
        } else {
          state = latestEvt.state;
          const p = parseJsonObject(latestEvt.payload_json);
          step = typeof p.step === 'string' ? p.step : state === 'WORKING' ? 'Generating response' : 'Reasoning';
        }
      } else if (evtIsNewer && latestEvt && (latestEvt.state === 'COMPLETED' || latestEvt.state === 'FAILED')) {
        state = isAgentRunActive ? 'WORKING' : latestEvt.state;
      } else if (task?.status === 'running') {
        if (taskIsStale && evtIsStale && !isAgentRunActive) {
          state = a.status === 'Paused' ? 'PAUSED' : 'IDLE';
        } else {
          state = latestEvt?.state === 'WORKING' || latestEvt?.state === 'THINKING' || latestEvt?.state === 'WAITING'
            ? latestEvt.state
            : 'THINKING';
          const p = latestEvt ? parseJsonObject(latestEvt.payload_json) : {};
          step = typeof p.step === 'string' ? p.step : state === 'WORKING' ? 'Generating response' : 'Reasoning';
        }
      } else if (isAgentRunActive) {
        state = 'WORKING';
        step = 'Running active turn';
      } else if (task?.status === 'queued' || task?.status === 'retry_wait') {
        state = 'WAITING';
        step = task.status === 'retry_wait' ? 'Waiting for retry backoff' : 'Queued';
      } else if (task?.status === 'completed') {
        state = 'COMPLETED';
      } else if (task?.status === 'failed') {
        state = 'FAILED';
      }

      const updatedAt = evtIsNewer && latestEvt ? latestEvt.created_at : (task?.updated_at ?? a.updated_at);
      return {
        agentId: a.id,
        name: a.name,
        icon: a.icon,
        color: a.color,
        avatarColor: a.avatar_color ?? undefined,
        state,
        taskId: task?.id,
        taskTitle: task?.prompt ? task.prompt.slice(0, 80) : undefined,
        step,
        provider: task?.provider_id ?? undefined,
        modelId: task?.model_id ?? undefined,
        startedAt: task?.started_at ?? task?.created_at,
        updatedAt,
        collaboration: task?.parent_task_id ? 'collaborating' : 'solo',
        lastError: task?.last_error ?? undefined,
      };
    });

    return { latestSeq: this.getLatestSeq(), agents: snapshots };
  }

  getCompanionSettings(): CompanionSettings { return this.companionSettings.get(); }
  updateCompanionSettings(patch: Partial<CompanionSettings>): CompanionSettings { return this.companionSettings.update(patch); }
}


