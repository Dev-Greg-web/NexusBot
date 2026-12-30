import type { DatabaseSync } from 'node:sqlite';
import { SqliteUsageRepository } from '../../../shared/database/repositories/sqliteUsageRepo.ts';
import { ConnectorRepository } from '../../../modules/connectors/connectorRepo.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';

export interface ExtendedUsageSummaryResponse {
  summary: ReturnType<SqliteUsageRepository['getSummary']>;
  todayTokens: number;
  todayCostUsd: number;
  todayRequests: number;
  freeRequestsCount: number;
  freeSharePercent: number;
  activeConnectorsCount: number;
  totalConnectorsCount: number;
  activeTasksCount: number;
  emergencyStopped: boolean;
}

export function buildExtendedUsageSummary(db: DatabaseSync): ExtendedUsageSummaryResponse {
  const usageRepo = new SqliteUsageRepository(db);
  const summary = usageRepo.getSummary();
  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const row = db
    .prepare(`
      SELECT
        COUNT(*) AS req_count,
        COALESCE(SUM(total_tokens), 0) AS tok_sum,
        COALESCE(SUM(CASE WHEN estimated_cost_usd IS NOT NULL THEN estimated_cost_usd ELSE 0 END), 0) AS cost_sum,
        SUM(CASE WHEN (estimated_cost_usd IS NULL OR estimated_cost_usd = 0) THEN 1 ELSE 0 END) AS free_count
      FROM usage_ledger
      WHERE created_at >= ?
    `)
    .get(sinceIso) as {
    req_count: number;
    tok_sum: number;
    cost_sum: number;
    free_count: number | null;
  };

  const todayRequests = Number(row?.req_count ?? 0);
  const todayTokens = Number(row?.tok_sum ?? 0);
  const todayCostUsd = Number(Number(row?.cost_sum ?? 0).toFixed(6));
  const freeRequestsCount = Number(row?.free_count ?? 0);
  const freeSharePercent = todayRequests > 0 ? Math.round((freeRequestsCount / todayRequests) * 100) : 100;

  const connectors = new ConnectorRepository(db).list();
  const totalConnectorsCount = connectors.length;
  const activeConnectorsCount = connectors.filter((c) => c.enabled).length;

  const taskRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM tasks WHERE status = 'running'`)
    .get() as { cnt: number } | undefined;
  const activeTasksCount = Number(taskRow?.cnt ?? 0);

  return {
    summary,
    todayTokens,
    todayCostUsd,
    todayRequests,
    freeRequestsCount,
    freeSharePercent,
    activeConnectorsCount,
    totalConnectorsCount,
    activeTasksCount,
    emergencyStopped: killSwitch.isStopped(),
  };
}
