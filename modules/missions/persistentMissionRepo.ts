import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { suggestWorkspaceBranch } from './persistentMissionPlanner.ts';
import {
  detectIrreversibleExternalAction,
  detectMutatingMissionAction,
  normalizeExecutionMode,
  redactMissionText,
  type CreateMissionInput,
  type MissionCheckpoint,
  type MissionErrorEntry,
  type MissionHistoryEntry,
  type MissionPlanStep,
  type MissionStepStatus,
  type MissionVerificationType,
  type PersistentExecutionMode,
  type PersistentMissionRecord,
  type PersistentMissionStatus,
} from './persistentMissionTypes.ts';

export {
  detectIrreversibleExternalAction,
  detectMutatingMissionAction,
  normalizeExecutionMode,
  redactMissionText,
  type CreateMissionInput,
  type MissionCheckpoint,
  type MissionErrorEntry,
  type MissionHistoryEntry,
  type MissionPlanStep,
  type MissionStepStatus,
  type MissionVerificationType,
  type PersistentExecutionMode,
  type PersistentMissionRecord,
  type PersistentMissionStatus,
};

interface RawRow {
  id: string;
  title: string;
  goal_prompt: string;
  target_url: string | null;
  agent_id: string;
  execution_mode?: string | null;
  workspace_branch?: string | null;
  report_asset_id?: string | null;
  status: PersistentMissionStatus;
  interval_minutes: number;
  ends_at: string;
  max_iterations: number;
  token_budget: number;
  iteration_count: number;
  tokens_used: number;
  safe_mode: number;
  checkpoint_json: string;
  last_run_at: string | null;
  next_run_at: string;
  final_report: string | null;
  created_at: string;
  updated_at: string;
}

function mapRow(r: RawRow): PersistentMissionRecord {
  let checkpoint: MissionCheckpoint = {};
  try {
    const parsed = JSON.parse(r.checkpoint_json);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      checkpoint = parsed as MissionCheckpoint;
    }
  } catch { /* keep empty */ }
  return {
    id: r.id,
    title: r.title,
    goalPrompt: r.goal_prompt,
    targetUrl: r.target_url,
    agentId: r.agent_id,
    executionMode: normalizeExecutionMode(r.execution_mode),
    workspaceBranch: r.workspace_branch ?? null,
    reportAssetId: r.report_asset_id ?? null,
    status: r.status,
    intervalMinutes: Number(r.interval_minutes),
    endsAt: r.ends_at,
    maxIterations: Number(r.max_iterations),
    tokenBudget: Number(r.token_budget),
    iterationCount: Number(r.iteration_count),
    tokensUsed: Number(r.tokens_used),
    safeMode: Boolean(r.safe_mode),
    checkpoint,
    lastRunAt: r.last_run_at,
    nextRunAt: r.next_run_at,
    finalReport: r.final_report,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class PersistentMissionRepo {
  constructor(private readonly db: DatabaseSync) {}

  create(input: CreateMissionInput): PersistentMissionRecord {
    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const executionMode = normalizeExecutionMode(input.executionMode);
    const minInterval = executionMode === 'autonomous' ? 0 : 1;
    const rawInterval = input.intervalMinutes ?? (executionMode === 'autonomous' ? 0 : 15);
    const intervalMinutes = Math.max(minInterval, Math.min(120, Math.round(rawInterval)));
    const rawMinutes = typeof input.durationMinutes === 'number' && Number.isFinite(input.durationMinutes)
      ? input.durationMinutes
      : Number(input.durationHours ?? 4) * 60;
    const durationMinutes = Math.max(1, Math.min(24 * 60, Math.round(rawMinutes)));
    const endsAt = input.endsAt && !Number.isNaN(Date.parse(input.endsAt))
      ? new Date(Math.min(Date.parse(input.endsAt), now.getTime() + 24 * 3_600_000)).toISOString()
      : new Date(now.getTime() + durationMinutes * 60_000).toISOString();
    const id = `msn-${randomUUID().slice(0, 10)}`;
    const title = (input.title?.trim() || input.goalPrompt.trim()).slice(0, 90);
    const defaultMaxIter = intervalMinutes === 0 ? 24 : Math.max(1, Math.ceil(durationMinutes / intervalMinutes));
    const maxIterations = Math.max(1, Math.min(288, Math.round(input.maxIterations ?? defaultMaxIter)));
    const defaultBudget = executionMode === 'autonomous' ? 100_000 : 50_000;
    const tokenBudget = Math.max(1000, Math.min(1_000_000, Math.round(input.tokenBudget ?? defaultBudget)));
    const safeMode = input.safeMode !== false ? 1 : 0;
    const workspaceBranch = input.workspaceBranch?.trim() || suggestWorkspaceBranch(id, input.goalPrompt, executionMode);

    this.db.prepare(
      `INSERT INTO persistent_missions (
        id, title, goal_prompt, target_url, agent_id, execution_mode, workspace_branch, report_asset_id,
        status, interval_minutes, ends_at, max_iterations, token_budget, iteration_count, tokens_used,
        safe_mode, checkpoint_json, last_run_at, next_run_at, final_report, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'running', ?, ?, ?, ?, 0, 0, ?, '{}', NULL, ?, NULL, ?, ?)`,
    ).run(
      id, title, input.goalPrompt.trim(), input.targetUrl?.trim() || null,
      input.agentId?.trim() || 'nexus-orchestrator', executionMode, workspaceBranch,
      intervalMinutes, endsAt, maxIterations, tokenBudget, safeMode, nowIso, nowIso, nowIso,
    );
    return this.getById(id)!;
  }

  getById(id: string): PersistentMissionRecord | null {
    const row = this.db.prepare('SELECT * FROM persistent_missions WHERE id = ?').get(id) as RawRow | undefined;
    return row ? mapRow(row) : null;
  }

  list(limit = 50): PersistentMissionRecord[] {
    const rows = this.db.prepare(
      'SELECT * FROM persistent_missions ORDER BY created_at DESC LIMIT ?',
    ).all(Math.max(1, Math.min(200, limit))) as unknown as RawRow[];
    return rows.map(mapRow);
  }

  listDue(nowIso: string): PersistentMissionRecord[] {
    const rows = this.db.prepare(
      `SELECT * FROM persistent_missions WHERE status = 'running' AND next_run_at <= ? ORDER BY next_run_at ASC`,
    ).all(nowIso) as unknown as RawRow[];
    return rows.map(mapRow);
  }

  update(id: string, patch: Partial<{
    executionMode: PersistentExecutionMode;
    workspaceBranch: string | null;
    reportAssetId: string | null;
    status: PersistentMissionStatus;
    iterationCount: number;
    tokensUsed: number;
    checkpoint: MissionCheckpoint;
    lastRunAt: string | null;
    nextRunAt: string;
    finalReport: string | null;
    updatedAt: string;
  }>): PersistentMissionRecord | null {
    const cur = this.getById(id);
    if (!cur) return null;
    const rawCp = patch.checkpoint ?? cur.checkpoint;
    const cp: MissionCheckpoint = rawCp.pendingReason
      ? { ...rawCp, pendingReason: redactMissionText(rawCp.pendingReason) }
      : rawCp;
    const updatedAt = patch.updatedAt ?? new Date().toISOString();
    this.db.prepare(
      `UPDATE persistent_missions SET
        execution_mode = ?, workspace_branch = ?, report_asset_id = ?,
        status = ?, iteration_count = ?, tokens_used = ?, checkpoint_json = ?,
        last_run_at = ?, next_run_at = ?, final_report = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      patch.executionMode ?? cur.executionMode,
      patch.workspaceBranch !== undefined ? patch.workspaceBranch : cur.workspaceBranch,
      patch.reportAssetId !== undefined ? patch.reportAssetId : cur.reportAssetId,
      patch.status ?? cur.status,
      patch.iterationCount ?? cur.iterationCount,
      patch.tokensUsed ?? cur.tokensUsed,
      JSON.stringify(cp),
      patch.lastRunAt !== undefined ? patch.lastRunAt : cur.lastRunAt,
      patch.nextRunAt ?? cur.nextRunAt,
      patch.finalReport !== undefined ? patch.finalReport : cur.finalReport,
      updatedAt,
      id,
    );
    return this.getById(id);
  }

  pauseAllActive(reason = 'Emergency Stop'): number {
    const nowIso = new Date().toISOString();
    const active = this.db.prepare(`SELECT * FROM persistent_missions WHERE status = 'running'`).all() as unknown as RawRow[];
    for (const r of active) {
      const m = mapRow(r);
      this.update(m.id, {
        status: 'paused',
        checkpoint: { ...m.checkpoint, pendingReason: redactMissionText(reason) },
        updatedAt: nowIso,
      });
    }
    return active.length;
  }

  delete(id: string): boolean {
    const info = this.db.prepare('DELETE FROM persistent_missions WHERE id = ?').run(id);
    return Number(info.changes ?? 0) > 0;
  }
}
