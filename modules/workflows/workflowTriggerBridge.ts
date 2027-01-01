import type { DatabaseSync } from 'node:sqlite';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { SqliteProactiveRepository } from '../../shared/database/repositories/sqliteProactiveRepo.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import type { TriggerNodeConfig, WorkflowNode } from '../../shared/contracts/workflowTypes.ts';

export interface RegisteredCronTrigger {
  workflowId: string;
  nodeId: string;
  cronExpr: string;
  updatedAt: string;
}

export interface RegisteredFileWatchTrigger {
  workflowId: string;
  nodeId: string;
  watchPath: string;
  updatedAt: string;
}

const cronTriggers = new Map<string, RegisteredCronTrigger>();
const fileWatchTriggers = new Map<string, RegisteredFileWatchTrigger>();

export function getRegisteredCronTriggers(workflowId?: string): RegisteredCronTrigger[] {
  const all = [...cronTriggers.values()];
  return workflowId ? all.filter((t) => t.workflowId === workflowId) : all;
}

export function getRegisteredFileWatchTriggers(workflowId?: string): RegisteredFileWatchTrigger[] {
  const all = [...fileWatchTriggers.values()];
  return workflowId ? all.filter((t) => t.workflowId === workflowId) : all;
}

function persistCronSchedule(db: DatabaseSync, workflowId: string, nodeId: string, cronExpr: string): void {
  try {
    const proactiveRepo = new SqliteProactiveRepository(db);
    const triggerId = `trg-wf-${workflowId}-${nodeId}`.slice(0, 64);
    const schedId = `sch-wf-${workflowId}-${nodeId}`.slice(0, 64);
    const existingTrigger = proactiveRepo.getTrigger(triggerId);
    if (!existingTrigger) {
      const targetAgentId = new SqliteAgentRepository(db).list()[0]?.id ?? 'nexus-orchestrator';
      proactiveRepo.createTrigger({
        id: triggerId,
        name: `Workflow ${workflowId} (${nodeId})`,
        kind: 'schedule',
        eventType: 'workflow.run',
        targetAgentId,
        promptTemplate: `Run workflow ${workflowId}`,
        enabled: true,
      });
    }
    const existingSched = proactiveRepo.getSchedule(schedId);
    const nextRunAt = new Date(Date.now() + 60_000).toISOString();
    if (existingSched) {
      proactiveRepo.updateSchedule(schedId, { cronExpr, enabled: true, nextRunAt });
    } else {
      proactiveRepo.createSchedule({
        id: schedId,
        triggerId,
        cronExpr,
        timezone: 'Europe/Warsaw',
        enabled: true,
        nextRunAt,
      });
    }
  } catch {
    // Non-blocking persistence fallback (e.g. if agents/triggers tables unavailable)
  }
}

export async function syncWorkflowTriggers(workflowId: string, dbOverride?: DatabaseSync): Promise<void> {
  for (const [key, val] of [...cronTriggers.entries()]) {
    if (val.workflowId === workflowId) cronTriggers.delete(key);
  }
  for (const [key, val] of [...fileWatchTriggers.entries()]) {
    if (val.workflowId === workflowId) fileWatchTriggers.delete(key);
  }

  let db: DatabaseSync;
  try {
    db = dbOverride ?? getDatabase();
  } catch {
    return;
  }

  const row = db
    .prepare('SELECT nodes_json FROM workflows WHERE id = ?')
    .get(workflowId) as { nodes_json: string } | undefined;
  if (!row) return;

  let nodes: WorkflowNode[] = [];
  try {
    nodes = JSON.parse(row.nodes_json || '[]') as WorkflowNode[];
  } catch {
    return;
  }

  const now = new Date().toISOString();
  for (const node of nodes) {
    if (node.type !== 'trigger') continue;
    const cfg = (node.data?.config ?? {}) as Partial<TriggerNodeConfig>;
    const key = `${workflowId}:${node.id}`;
    if (cfg.mode === 'schedule' && cfg.cronExpr?.trim()) {
      const cronExpr = cfg.cronExpr.trim();
      cronTriggers.set(key, {
        workflowId,
        nodeId: node.id,
        cronExpr,
        updatedAt: now,
      });
      persistCronSchedule(db, workflowId, node.id, cronExpr);
    } else if (cfg.mode === 'file_watch' && cfg.watchPath?.trim()) {
      fileWatchTriggers.set(key, {
        workflowId,
        nodeId: node.id,
        watchPath: cfg.watchPath.trim(),
        updatedAt: now,
      });
    }
  }
}
