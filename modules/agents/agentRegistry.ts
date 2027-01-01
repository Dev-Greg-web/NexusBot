import type { DatabaseSync } from 'node:sqlite';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { isProtectedSystemAgent } from '../orchestrator/systemOrchestrator.ts';

export const WORKFLOW_ARCHITECT_AGENT = {
  id: 'workflow-architect',
  name: 'Workflow Architect & Automation Builder',
  description: 'Projektuje i buduje automatyzacje workflow na podstawie opisu w języku naturalnym.',
  tools: ['add_node', 'update_node', 'remove_node', 'connect_nodes', 'disconnect_nodes', 'validate_graph'],
} as const;

export interface AgentRegistryEntry {
  id: string;
  name: string;
  description: string;
  category: string;
  role: string;
  isSystem: boolean;
  capabilities: string[];
  tools: string[];
  permissions: Record<string, boolean>;
  proactive: boolean;
  status: AgentRecord['status'];
  provider?: string;
  modelId?: string;
  hasModel: boolean;
  unavailableReason?: string;
  activeTaskCount: number;
  availability: 'available' | 'busy' | 'unavailable';
  recentSuccessRate: number;
}

export function hasConfiguredModel(agent: Pick<AgentRecord, 'aiConfig'> | null | undefined): boolean {
  const cfg = agent?.aiConfig;
  if (!cfg) return false;
  if (cfg.primary?.modelId?.trim()) return true;
  if (Array.isArray(cfg.fallbacks) && cfg.fallbacks.some((f) => Boolean(f?.modelId?.trim()))) return true;
  if (cfg.mode === 'free_pool' && (cfg.useOpenRouterFreeAuto || (Array.isArray(cfg.freePoolIds) && cfg.freePoolIds.length > 0))) {
    return true;
  }
  return false;
}

export interface AgentMatchResult {
  entry: AgentRegistryEntry;
  score: number;
  reason: string;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'you',
  'jak', 'dla', 'oraz', 'czy', 'nie', 'jest', 'zrob', 'proszę',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9ąęćłńóśźż_-]+/gi, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function getWorkloadMap(db: DatabaseSync): Map<string, number> {
  const rows = db
    .prepare("SELECT agent_id, COUNT(*) AS c FROM tasks WHERE status IN ('queued', 'running', 'retry_wait') GROUP BY agent_id")
    .all() as { agent_id: string; c: number }[];
  return new Map(rows.map((r) => [r.agent_id, Number(r.c)]));
}

function getSuccessRateMap(db: DatabaseSync): Map<string, number> {
  const rows = db
    .prepare(`
      SELECT agent_id,
             SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS ok_cnt,
             COUNT(*) AS total_cnt
      FROM tasks
      WHERE status IN ('completed', 'failed')
      GROUP BY agent_id
    `)
    .all() as { agent_id: string; ok_cnt: number; total_cnt: number }[];
  const map = new Map<string, number>();
  for (const r of rows) {
    const total = Number(r.total_cnt);
    map.set(r.agent_id, total > 0 ? Number(r.ok_cnt) / total : 0.8);
  }
  return map;
}

export function listRegistryEntries(db: DatabaseSync): AgentRegistryEntry[] {
  const agents = new SqliteAgentRepository(db).list();
  const workload = getWorkloadMap(db);
  const successRates = getSuccessRateMap(db);

  return agents.map((a) => {
    const activeTaskCount = workload.get(a.id) ?? 0;
    const isSystem = isProtectedSystemAgent(a.id, a);
    const hasModel = hasConfiguredModel(a);
    let unavailableReason: string | undefined;
    let availability: AgentRegistryEntry['availability'] = 'available';
    if (a.status === 'Paused') {
      availability = 'unavailable';
      unavailableReason = 'Agent is paused';
    } else if (activeTaskCount >= 3) {
      availability = 'busy';
    }
    if (!hasModel && !unavailableReason) {
      unavailableReason = 'No primary or fallback model configured';
    }
    return {
      id: a.id,
      name: a.name,
      description: a.description,
      category: a.category,
      role: a.role ?? 'specialist',
      isSystem,
      capabilities: a.capabilities ?? [],
      tools: a.tools ?? [],
      permissions: a.permissions ?? {},
      proactive: a.proactive !== false,
      status: a.status,
      provider: a.aiConfig.primary?.provider,
      modelId: a.aiConfig.primary?.modelId,
      hasModel,
      unavailableReason,
      activeTaskCount,
      availability,
      recentSuccessRate: Number((successRates.get(a.id) ?? 0.85).toFixed(2)),
    };
  });
}

export function matchAgentsForTask(
  db: DatabaseSync,
  criteria: {
    taskDescription: string;
    requiredCapabilities?: string[];
    requiredPermissions?: string[];
    excludeAgentIds?: string[];
    minScore?: number;
    requireConfiguredModel?: boolean;
  },
): AgentMatchResult[] {
  const excluded = new Set(criteria.excludeAgentIds ?? []);
  const minScore = criteria.minScore ?? 2;
  const entries = listRegistryEntries(db).filter(
    (e) =>
      !e.isSystem &&
      e.availability !== 'unavailable' &&
      !excluded.has(e.id) &&
      (!criteria.requireConfiguredModel || e.hasModel),
  );
  const taskTokens = tokenize(criteria.taskDescription);
  const reqCaps = (criteria.requiredCapabilities ?? []).map((c) => c.toLowerCase());
  const reqPerms = criteria.requiredPermissions ?? [];
  const results: AgentMatchResult[] = [];

  for (const entry of entries) {
    if (
      reqPerms.some((perm) =>
        perm.startsWith('computer.') ? entry.permissions[perm] !== true : entry.permissions[perm] === false,
      )
    ) {
      continue;
    }

    const reasons: string[] = [];
    let score = 0;
    const capsLower = entry.capabilities.map((c) => c.toLowerCase());
    const haystack = `${entry.category} ${entry.description} ${entry.capabilities.join(' ')} ${entry.tools.join(' ')} ${entry.name}`.toLowerCase();

    for (const cap of reqCaps) {
      if (capsLower.includes(cap) || haystack.includes(cap)) {
        score += 4;
        reasons.push(`capability:${cap}`);
      }
    }
    const matchedTokens = new Set<string>();
    for (const tok of taskTokens) {
      const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const boundaryRe = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu');
      if (boundaryRe.test(haystack) && !matchedTokens.has(tok)) {
        matchedTokens.add(tok);
        score += boundaryRe.test(entry.category) ? 3 : 2;
      }
    }
    if (matchedTokens.size > 0) {
      reasons.push(`match:${[...matchedTokens].slice(0, 4).join(',')}`);
    }

    if (entry.availability === 'busy') score -= 2;
    if (entry.hasModel) score += 2;
    score += entry.recentSuccessRate * 1.5;

    if (score >= minScore && (reasons.length > 0 || reqCaps.length === 0)) {
      results.push({
        entry,
        score: Number(score.toFixed(2)),
        reason: reasons.length > 0 ? reasons.join('; ') : `available ${entry.category}`,
      });
    }
  }

  return results.sort((a, b) => b.score - a.score);
}

export function buildRegistryPromptSummary(db: DatabaseSync): string {
  const entries = listRegistryEntries(db).filter((e) => !e.isSystem);
  if (entries.length === 0) return 'No user-created specialist agents are currently registered. Execute tasks yourself.';
  return entries
    .map((e) => {
      const caps = e.capabilities.length > 0 ? `caps=[${e.capabilities.join(',')}]` : `cat=${e.category}`;
      const cuPerms = Object.entries(e.permissions)
        .filter(([k, v]) => k.startsWith('computer.') && v === true)
        .map(([k]) => k);
      const cuSummary = cuPerms.length > 0 ? `, computer=[${cuPerms.join(',')}]` : '';
      return `- \`${e.id}\` (${e.name}) [${e.availability}, load=${e.activeTaskCount}, ${caps}${cuSummary}]: ${e.description.slice(0, 100)}`;
    })
    .join('\n');
}
