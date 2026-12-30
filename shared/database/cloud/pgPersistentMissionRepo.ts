import { randomUUID } from 'node:crypto';
import { suggestWorkspaceBranch } from '../../../modules/missions/persistentMissionPlanner.ts';
import {
  normalizeExecutionMode,
  redactMissionText,
  type CreateMissionInput,
  type MissionCheckpoint,
  type PersistentMissionRecord,
  type PersistentMissionStatus,
} from '../../../modules/missions/persistentMissionTypes.ts';
import { queryWithRetry } from './pgPool.ts';

function mapPgRow(r: Record<string, unknown>): PersistentMissionRecord {
  let checkpoint: MissionCheckpoint = {};
  try {
    const parsed = JSON.parse(String(r.checkpoint_json ?? '{}'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      checkpoint = parsed as MissionCheckpoint;
    }
  } catch { /* keep empty */ }
  return {
    id: String(r.id),
    title: String(r.title),
    goalPrompt: String(r.goal_prompt),
    targetUrl: r.target_url ? String(r.target_url) : null,
    agentId: String(r.agent_id ?? 'nexus-orchestrator'),
    executionMode: normalizeExecutionMode(r.execution_mode),
    workspaceBranch: r.workspace_branch ? String(r.workspace_branch) : null,
    reportAssetId: r.report_asset_id ? String(r.report_asset_id) : null,
    status: String(r.status) as PersistentMissionStatus,
    intervalMinutes: Number(r.interval_minutes ?? 15),
    endsAt: String(r.ends_at),
    maxIterations: Number(r.max_iterations ?? 24),
    tokenBudget: Number(r.token_budget ?? 100_000),
    iterationCount: Number(r.iteration_count ?? 0),
    tokensUsed: Number(r.tokens_used ?? 0),
    safeMode: Boolean(Number(r.safe_mode ?? 1)),
    checkpoint,
    lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
    nextRunAt: String(r.next_run_at),
    finalReport: r.final_report ? String(r.final_report) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export class PgPersistentMissionRepo {
  async create(input: CreateMissionInput): Promise<PersistentMissionRecord> {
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

    const res = await queryWithRetry(
      `INSERT INTO persistent_missions (
        id, title, goal_prompt, target_url, agent_id, execution_mode, workspace_branch, report_asset_id,
        status, interval_minutes, ends_at, max_iterations, token_budget, iteration_count, tokens_used,
        safe_mode, checkpoint_json, last_run_at, next_run_at, final_report, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,'running',$8,$9,$10,$11,0,0,$12,'{}',NULL,$13,NULL,$14,$15)
      RETURNING *`,
      [
        id, title, input.goalPrompt.trim(), input.targetUrl?.trim() || null,
        input.agentId?.trim() || 'nexus-orchestrator', executionMode, workspaceBranch,
        intervalMinutes, endsAt, maxIterations, tokenBudget, safeMode, nowIso, nowIso, nowIso,
      ],
    );
    return mapPgRow(res.rows[0]);
  }

  async getById(id: string): Promise<PersistentMissionRecord | null> {
    const res = await queryWithRetry('SELECT * FROM persistent_missions WHERE id = $1 LIMIT 1', [id]);
    return res.rows[0] ? mapPgRow(res.rows[0]) : null;
  }

  async list(limit = 50): Promise<PersistentMissionRecord[]> {
    const res = await queryWithRetry(
      'SELECT * FROM persistent_missions ORDER BY created_at DESC LIMIT $1',
      [Math.max(1, Math.min(200, limit))],
    );
    return res.rows.map(mapPgRow);
  }

  async listDue(nowIso: string): Promise<PersistentMissionRecord[]> {
    const res = await queryWithRetry(
      `SELECT * FROM persistent_missions WHERE status = 'running' AND next_run_at <= $1 ORDER BY next_run_at ASC`,
      [nowIso],
    );
    return res.rows.map(mapPgRow);
  }

  async update(id: string, patch: Partial<{
    executionMode: PersistentMissionRecord['executionMode'];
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
  }>): Promise<PersistentMissionRecord | null> {
    const cur = await this.getById(id);
    if (!cur) return null;
    const rawCp = patch.checkpoint ?? cur.checkpoint;
    const cp: MissionCheckpoint = rawCp.pendingReason
      ? { ...rawCp, pendingReason: redactMissionText(rawCp.pendingReason) }
      : rawCp;
    const updatedAt = patch.updatedAt ?? new Date().toISOString();
    const res = await queryWithRetry(
      `UPDATE persistent_missions SET
        execution_mode = $1, workspace_branch = $2, report_asset_id = $3,
        status = $4, iteration_count = $5, tokens_used = $6, checkpoint_json = $7,
        last_run_at = $8, next_run_at = $9, final_report = $10, updated_at = $11
       WHERE id = $12 RETURNING *`,
      [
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
      ],
    );
    return res.rows[0] ? mapPgRow(res.rows[0]) : null;
  }

  async pauseAllActive(reason = 'Emergency Stop'): Promise<number> {
    const activeRes = await queryWithRetry(`SELECT * FROM persistent_missions WHERE status = 'running'`);
    const nowIso = new Date().toISOString();
    for (const row of activeRes.rows) {
      const m = mapPgRow(row);
      await this.update(m.id, {
        status: 'paused',
        checkpoint: { ...m.checkpoint, pendingReason: redactMissionText(reason) },
        updatedAt: nowIso,
      });
    }
    return activeRes.rows.length;
  }

  async delete(id: string): Promise<boolean> {
    const res = await queryWithRetry('DELETE FROM persistent_missions WHERE id = $1', [id]);
    return Number(res.rowCount ?? 0) > 0;
  }
}
