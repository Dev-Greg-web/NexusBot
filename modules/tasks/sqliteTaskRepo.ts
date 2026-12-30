import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../../shared/database/db/connection.ts';
import { SqliteTaskArtifactRepository } from '../../shared/database/repositories/sqliteTaskArtifactRepo.ts';
import { parseArr, parseObj, rowToRun, rowToTask, type TaskRow, type TaskRunRow } from './taskRowMappers.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';
import type {
  EnqueueTaskInput, ITaskRepository, TaskArtifactRecord, TaskRecord, TaskRunRecord, TaskExecutionPhase, TaskStatus,
} from './taskInterfaces.ts';

export class SqliteTaskRepository implements ITaskRepository {
  private readonly db: DatabaseSync;
  private readonly artifacts: SqliteTaskArtifactRepository;
  constructor(db: DatabaseSync) { this.db = db; this.artifacts = new SqliteTaskArtifactRepository(db); }

  private writePhase(taskId: string, phase: TaskExecutionPhase): void {
    const row = this.db.prepare('SELECT payload_json FROM tasks WHERE id = ?').get(taskId) as { payload_json: string } | undefined;
    if (!row) return;
    this.db.prepare('UPDATE tasks SET payload_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify({ ...parseObj(row.payload_json), phase }), new Date().toISOString(), taskId);
  }
  setPhase(taskId: string, phase: TaskExecutionPhase): TaskRecord | null {
    return withTransaction(this.db, () => { this.writePhase(taskId, phase); return this.getById(taskId); });
  }

  markToolDispatchStarted(taskId: string): TaskRecord | null {
    return withTransaction(this.db, () => {
      const row = this.db.prepare('SELECT payload_json FROM tasks WHERE id = ?').get(taskId) as { payload_json: string } | undefined;
      if (!row) return null;
      this.db.prepare('UPDATE tasks SET payload_json = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify({ ...parseObj(row.payload_json), toolDispatchStarted: true, phase: 'WAITING_FOR_TOOL' }), new Date().toISOString(), taskId);
      return this.getById(taskId);
    });
  }

  enqueue(input: EnqueueTaskInput): { task: TaskRecord; created: boolean } {
    const prompt = input.prompt.trim();
    if (!prompt) throw new Error('Task prompt is required.');
    return withTransaction(this.db, () => {
      if (input.idempotencyKey) {
        const dup = this.db.prepare('SELECT * FROM tasks WHERE idempotency_key = ?').get(input.idempotencyKey) as unknown as TaskRow | undefined;
        if (dup) return { task: rowToTask(dup), created: false };
      }
      const nowMs = Date.now(), nowIso = new Date(nowMs).toISOString();
      const id = input.id?.trim() || `task-${nowMs}-${Math.random().toString(36).slice(2, 7)}`;
      const maxAttempts = Math.min(10, Math.max(1, Math.round(input.maxAttempts ?? 3)));
      this.db.prepare(`
        INSERT INTO tasks
          (id, idempotency_key, agent_id, parent_task_id, plan_id, depends_on_json, selection_reason,
           status, priority, prompt, payload_json, attempt, max_attempts, available_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, 0, ?, ?, ?, ?)
      `).run(
        id, input.idempotencyKey ?? null, input.agentId, input.parentTaskId ?? null,
        input.planId ?? null, JSON.stringify(input.dependsOn ?? []), input.selectionReason ?? null,
        Math.round(input.priority ?? 0), prompt, JSON.stringify({ ...(input.payload ?? {}), phase: 'QUEUED' }),
        maxAttempts, input.availableAt ?? nowMs, nowIso, nowIso,
      );
      return { task: this.getById(id)!, created: true };
    });
  }

  getById(id: string): TaskRecord | null {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as unknown as TaskRow | undefined;
    return row ? rowToTask(row) : null;
  }

  list(filter?: { agentId?: string; status?: TaskStatus; limit?: number }): TaskRecord[] {
    const clauses: string[] = [], params: (string | number)[] = [];
    if (filter?.agentId) { clauses.push('agent_id = ?'); params.push(filter.agentId); }
    if (filter?.status) { clauses.push('status = ?'); params.push(filter.status); }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(Math.min(200, Math.max(1, Math.round(filter?.limit ?? 50))));
    return (this.db.prepare(`SELECT * FROM tasks ${where} ORDER BY created_at DESC LIMIT ?`).all(...params) as unknown as TaskRow[]).map(rowToTask);
  }

  listByPlan(planId: string): TaskRecord[] {
    return (this.db.prepare('SELECT * FROM tasks WHERE plan_id = ? ORDER BY created_at ASC').all(planId) as unknown as TaskRow[]).map(rowToTask);
  }

  listByParent(parentTaskId: string): TaskRecord[] {
    return (this.db.prepare('SELECT * FROM tasks WHERE parent_task_id = ? ORDER BY created_at ASC').all(parentTaskId) as unknown as TaskRow[]).map(rowToTask);
  }

  markVerified(taskId: string, verified = true): TaskRecord | null {
    this.db.prepare('UPDATE tasks SET verified = ?, updated_at = ? WHERE id = ?').run(verified ? 1 : 0, new Date().toISOString(), taskId);
    return this.getById(taskId);
  }

  private cascadeFailDependents(failedDepId: string, reasonStatus: 'failed' | 'cancelled', nowIso: string): void {
    const queue = [failedDepId];
    const visited = new Set<string>(queue);
    while (queue.length > 0) {
      const currentDepId = queue.shift()!;
      const candidates = this.db
        .prepare(`SELECT id, depends_on_json FROM tasks WHERE status IN ('queued', 'retry_wait') AND depends_on_json != '[]'`)
        .all() as { id: string; depends_on_json: string }[];
      for (const candidate of candidates) {
        if (visited.has(candidate.id)) continue;
        const deps = parseArr(candidate.depends_on_json);
        if (!deps.includes(currentDepId)) continue;
        visited.add(candidate.id);
        const msg = `Dependency task ${currentDepId} ${reasonStatus}`;
        this.db
          .prepare(`UPDATE tasks SET status = 'failed', locked_by = NULL, locked_until = NULL, last_error = ?, updated_at = ? WHERE id = ?`)
          .run(msg, nowIso, candidate.id);
        this.writePhase(candidate.id, 'FAILED');
        queue.push(candidate.id);
      }
    }
  }

  cancel(id: string): TaskRecord | null {
    return withTransaction(this.db, () => {
      const existing = this.getById(id);
      if (!existing) return null;
      if (existing.status === 'completed' || existing.status === 'failed' || existing.status === 'cancelled') return existing;
      const nowIso = new Date().toISOString();
      this.db.prepare(`UPDATE tasks SET status = 'cancelled', locked_by = NULL, locked_until = NULL, updated_at = ? WHERE id = ?`).run(nowIso, id);
      this.writePhase(id, 'CANCELLED');
      this.db.prepare(`UPDATE task_runs SET status = 'cancelled', finished_at = ? WHERE task_id = ? AND status = 'running'`).run(nowIso, id);
      const updated = this.getById(id);
      if (updated?.status === 'cancelled') {
        this.cascadeFailDependents(id, 'cancelled', nowIso);
      }
      return updated;
    });
  }

  private depsSatisfied(rawDeps?: string | null): boolean {
    const deps = parseArr(rawDeps);
    if (deps.length === 0) return true;
    for (const depId of deps) {
      const row = this.db.prepare('SELECT status FROM tasks WHERE id = ?').get(depId) as { status: string } | undefined;
      if (!row || row.status !== 'completed') return false;
    }
    return true;
  }

  leaseNext(workerId: string, leaseMs: number, now = Date.now(), excludeAgentIds?: string[]): { task: TaskRecord; run: TaskRunRecord } | null {
    return withTransaction(this.db, () => {
      const excluded = excludeAgentIds && excludeAgentIds.length > 0 ? new Set(excludeAgentIds) : null;
      let row: TaskRow | undefined;
      for (let offset = 0; offset < 1000 && !row; offset += 100) {
        const candidates = this.db.prepare(`
          SELECT * FROM tasks
          WHERE status IN ('queued', 'retry_wait') AND available_at <= ?
          ORDER BY priority DESC, available_at ASC, created_at ASC
          LIMIT 100 OFFSET ?
        `).all(now, offset) as unknown as TaskRow[];
        if (candidates.length === 0) break;
        row = candidates.find((c) => {
          if (excluded && excluded.has(c.agent_id)) return false;
          return this.depsSatisfied(c.depends_on_json);
        });
      }
      if (!row) return null;

      const nowIso = new Date(now).toISOString();
      this.db.prepare(`
        UPDATE tasks SET status = 'running', attempt = ?, locked_by = ?, locked_until = ?, updated_at = ? WHERE id = ?
      `).run(Number(row.attempt) + 1, workerId, now + leaseMs, nowIso, row.id);
      this.writePhase(row.id, 'RUNNING');

      const runId = `run-${now}-${Math.random().toString(36).slice(2, 7)}`;
      this.db.prepare(`
        INSERT INTO task_runs (id, task_id, agent_id, status, output_text, started_at) VALUES (?, ?, ?, 'running', '', ?)
      `).run(runId, row.id, row.agent_id, nowIso);
      const runRow = this.db.prepare('SELECT * FROM task_runs WHERE id = ?').get(runId) as unknown as TaskRunRow;
      return { task: this.getById(row.id)!, run: rowToRun(runRow) };
    });
  }

  leaseById(taskId: string, workerId: string, leaseMs: number, now = Date.now()): { task: TaskRecord; run: TaskRunRecord } | null {
    return withTransaction(this.db, () => {
      const row = this.db.prepare(`
        SELECT * FROM tasks
        WHERE id = ? AND status IN ('queued', 'retry_wait') AND available_at <= ?
      `).get(taskId, now) as unknown as TaskRow | undefined;
      if (!row || !this.depsSatisfied(row.depends_on_json)) return null;

      const nowIso = new Date(now).toISOString();
      this.db.prepare(`
        UPDATE tasks SET status = 'running', attempt = ?, locked_by = ?, locked_until = ?, updated_at = ? WHERE id = ?
      `).run(Number(row.attempt) + 1, workerId, now + leaseMs, nowIso, row.id);
      this.writePhase(row.id, 'RUNNING');

      const runId = `run-${now}-${Math.random().toString(36).slice(2, 7)}`;
      this.db.prepare(`
        INSERT INTO task_runs (id, task_id, agent_id, status, output_text, started_at) VALUES (?, ?, ?, 'running', '', ?)
      `).run(runId, row.id, row.agent_id, nowIso);
      const runRow = this.db.prepare('SELECT * FROM task_runs WHERE id = ?').get(runId) as unknown as TaskRunRow;
      return { task: this.getById(row.id)!, run: rowToRun(runRow) };
    });
  }

  deferLeasedTask(taskId: string, runId: string, workerId: string, delayMs = 1500, now = Date.now()): boolean {
    return withTransaction(this.db, () => {
      const res = this.db.prepare(`
        UPDATE tasks
        SET status = 'queued', attempt = MAX(0, attempt - 1), locked_by = NULL, locked_until = NULL, available_at = ?, updated_at = ?
        WHERE id = ? AND status = 'running' AND locked_by = ?
      `).run(now + Math.max(250, delayMs), new Date(now).toISOString(), taskId, workerId);
      if (Number(res.changes) === 0) return false;
      this.writePhase(taskId, 'QUEUED');
      this.db.prepare('DELETE FROM task_runs WHERE id = ? AND task_id = ?').run(runId, taskId);
      return true;
    });
  }

  renewLease(taskId: string, workerId: string, leaseMs: number, now = Date.now()): boolean {
    const res = this.db
      .prepare(`UPDATE tasks SET locked_until = ?, updated_at = ? WHERE id = ? AND status = 'running' AND locked_by = ?`)
      .run(now + leaseMs, new Date(now).toISOString(), taskId, workerId);
    return Number(res.changes) > 0;
  }

  updateRunOutput(runId: string, outputText: string): void {
    this.db
      .prepare(`UPDATE task_runs SET output_text = ? WHERE id = ? AND status = 'running'`)
      .run(outputText, runId);
  }

  addArtifact(runId: string, kind: string, name: string, content: string, metadata: Pick<TaskArtifactRecord, 'uri' | 'sizeBytes' | 'verificationStatus' | 'toolName'> = {}): TaskArtifactRecord {
    return this.artifacts.add(runId, kind, name, content, metadata);
  }

  updateArtifactVerification(taskId: string, uri: string, verificationStatus: 'pending' | 'passed' | 'failed' | 'skipped', toolName?: string): void {
    this.artifacts.updateVerification(taskId, uri, verificationStatus, toolName);
  }

  listArtifacts(taskId: string): TaskArtifactRecord[] {
    return this.artifacts.list(taskId);
  }

  recoverExpiredLeases(now = Date.now()): number {
    return withTransaction(this.db, () => {
      const nowIso = new Date(now).toISOString();
      const expired = this.db
        .prepare(`SELECT id, attempt, max_attempts, payload_json FROM tasks WHERE status = 'running' AND locked_until <= ?`)
        .all(now) as { id: string; attempt: number; max_attempts: number; payload_json: string }[];
      for (const row of expired) {
        const exhausted = Number(row.attempt) >= Number(row.max_attempts);
        const dispatchMayHaveStarted = Boolean(parseObj(row.payload_json).toolDispatchStarted);
        if (exhausted || dispatchMayHaveStarted) {
          const reason = dispatchMayHaveStarted
            ? 'Worker lease expired after a tool dispatch may have started; automatic replay was blocked to avoid duplicate side effects.'
            : 'Lease expired after max attempts';
          this.db
            .prepare(`UPDATE tasks SET status = 'failed', locked_by = NULL, locked_until = NULL, last_error = ?, updated_at = ? WHERE id = ?`)
            .run(reason, nowIso, row.id);
          this.writePhase(row.id, 'FAILED');
          this.cascadeFailDependents(row.id, 'failed', nowIso);
        } else {
          this.db
            .prepare(`UPDATE tasks SET status = 'queued', locked_by = NULL, locked_until = NULL, last_error = 'Recovered after expired lease', updated_at = ? WHERE id = ?`)
            .run(nowIso, row.id);
          this.writePhase(row.id, 'RECOVERING');
        }
        const runError = dispatchMayHaveStarted
          ? 'Tool outcome uncertain after worker lease expiry; automatic replay blocked.'
          : 'Lease expired (recovered)';
        this.db.prepare(`UPDATE task_runs SET status = 'failed', error_message = ?, finished_at = ? WHERE task_id = ? AND status = 'running'`).run(runError, nowIso, row.id);
      }
      return expired.length;
    });
  }

  /**
   * Prevents stale desktop / live_handoff tasks from auto-clicking on server restart.
   * Non-desktop tasks remain unaffected.
   */
  pauseStaleDesktopTasks(now = Date.now()): number {
    return withTransaction(this.db, () => {
      const nowIso = new Date(now).toISOString();
      const rows = this.db
        .prepare(`SELECT id, selection_reason, payload_json FROM tasks WHERE status IN ('queued', 'running')`)
        .all() as { id: string; selection_reason: string | null; payload_json: string }[];
      const targets = rows.filter((row) => {
        if (row.selection_reason === 'live_handoff') return true;
        return Boolean(parseObj(row.payload_json).requiresDesktop);
      });
      const reason = 'Wstrzymano przy starcie serwera — zadanie wymaga kontroli pulpitu.';
      for (const row of targets) {
        this.db
          .prepare(`UPDATE tasks SET status = 'cancelled', locked_by = NULL, locked_until = NULL, last_error = ?, updated_at = ? WHERE id = ?`)
          .run(reason, nowIso, row.id);
        this.writePhase(row.id, 'PAUSED');
        this.db
          .prepare(`UPDATE task_runs SET status = 'cancelled', error_message = ?, finished_at = ? WHERE task_id = ? AND status = 'running'`)
          .run(reason, nowIso, row.id);
      }
      return targets.length;
    });
  }

  completeRun(taskId: string, runId: string, outputText: string, providerId?: ProviderId, modelId?: string): TaskRecord | null {
    return withTransaction(this.db, () => {
      const task = this.getById(taskId);
      if (!task || task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') return null;
      const nowIso = new Date().toISOString();
      this.db.prepare(`UPDATE task_runs SET status = 'completed', output_text = ?, provider_id = ?, model_id = ?, finished_at = ? WHERE id = ?`).run(outputText, providerId ?? null, modelId ?? null, nowIso, runId);
      this.db.prepare(`UPDATE tasks SET status = 'completed', locked_by = NULL, locked_until = NULL, last_error = NULL, updated_at = ? WHERE id = ?`).run(nowIso, taskId);
      this.writePhase(taskId, 'COMPLETED');
      return this.getById(taskId);
    });
  }

  failRun(taskId: string, runId: string, errorMessage: string, retryable: boolean, backoffMs = 5000, outputText?: string, providerId?: ProviderId, modelId?: string): TaskRecord | null {
    return withTransaction(this.db, () => {
      const task = this.getById(taskId);
      if (!task || task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') return null;
      const nowMs = Date.now(), nowIso = new Date(nowMs).toISOString();
      this.db
        .prepare(`UPDATE task_runs SET status = 'failed', error_message = ?, output_text = COALESCE(?, output_text), provider_id = COALESCE(?, provider_id), model_id = COALESCE(?, model_id), finished_at = ? WHERE id = ?`)
        .run(errorMessage, outputText ?? null, providerId ?? null, modelId ?? null, nowIso, runId);
      const isInvalidModel = /invalid_model|HTTP\s*404|model.*not found/i.test(errorMessage);
      const willRetry = retryable && !isInvalidModel && task.attempt < task.maxAttempts;
      this.db.prepare(`UPDATE tasks SET status = ?, available_at = ?, locked_by = NULL, locked_until = NULL, last_error = ?, updated_at = ? WHERE id = ?`)
        .run(willRetry ? 'retry_wait' : 'failed', willRetry ? nowMs + backoffMs : task.availableAt, errorMessage, nowIso, taskId);
      this.writePhase(taskId, willRetry ? 'RECOVERING' : 'FAILED');
      if (!willRetry) {
        this.cascadeFailDependents(taskId, 'failed', nowIso);
      }
      return this.getById(taskId);
    });
  }

  listRuns(taskId: string): TaskRunRecord[] {
    return (this.db.prepare('SELECT * FROM task_runs WHERE task_id = ? ORDER BY started_at DESC').all(taskId) as unknown as TaskRunRow[]).map(rowToRun);
  }
}



