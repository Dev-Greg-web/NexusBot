import { createHash } from 'node:crypto';
import { WORKFLOW_ARCHITECT_AGENT } from '../../../modules/agents/agentRegistry.ts';
import { STARTER_SPECIALIST_BOTS } from '../../../modules/agents/starterBots.ts';
import {
  DEFAULT_ORCHESTRATOR_COMPUTER_PERMISSIONS,
  ORCHESTRATOR_CORE_INSTRUCTIONS,
  ORCHESTRATOR_ID,
  ORCHESTRATOR_NAME,
  ORCHESTRATOR_ROLE,
} from '../../../modules/orchestrator/systemOrchestrator.ts';
import { DEFAULT_ACTIVE_GEMINI_MODEL } from '../../providers/deprecatedModels.ts';
import type { PgPoolLike } from './pgPool.ts';

interface SeedAgentRow {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  color: string;
  avatarColor: string | null;
  status: string;
  pinned: number;
  role: string;
  proactive: number;
  isSystem: number;
  capabilities: string[];
  tools: string[];
  permissions: Record<string, boolean>;
  instructions: string;
}

const DEFAULT_FALLBACKS_JSON = JSON.stringify([{ provider: 'openrouter', modelId: 'openrouter/free' }]);

function buildStarterAgentRows(): SeedAgentRow[] {
  const orchestrator: SeedAgentRow = {
    id: ORCHESTRATOR_ID,
    name: ORCHESTRATOR_NAME,
    description: 'Stały koordynator systemu wieloagentowego NEXUS: planuje, deleguje i weryfikuje zadania.',
    category: 'Operations',
    icon: 'fuzzy-hexagon',
    color: 'indigo',
    avatarColor: '#3B82F6',
    status: 'Ready',
    pinned: 1,
    role: ORCHESTRATOR_ROLE,
    proactive: 1,
    isSystem: 1,
    capabilities: ['orchestration', 'planning', 'delegation', 'verification', 'research', 'coding'],
    tools: ['delegate', 'web_search', 'files', 'documents', 'presentations'],
    permissions: {
      ...DEFAULT_ORCHESTRATOR_COMPUTER_PERMISSIONS,
      delegate: true,
      readMemory: true,
      writeMemory: true,
    },
    instructions: ORCHESTRATOR_CORE_INSTRUCTIONS,
  };

  const specialists: SeedAgentRow[] = STARTER_SPECIALIST_BOTS.map((seed) => ({
    id: seed.id,
    name: seed.name,
    description: seed.description,
    category: seed.category,
    icon: seed.icon,
    color: seed.color,
    avatarColor: seed.avatarColor ?? null,
    status: 'Ready',
    pinned: seed.pinned ? 1 : 0,
    role: 'specialist',
    proactive: 1,
    isSystem: 0,
    capabilities: seed.capabilities,
    tools: seed.tools,
    permissions: seed.permissions,
    instructions: seed.instructions,
  }));

  const architect: SeedAgentRow = {
    id: WORKFLOW_ARCHITECT_AGENT.id,
    name: WORKFLOW_ARCHITECT_AGENT.name,
    description: WORKFLOW_ARCHITECT_AGENT.description,
    category: 'Operations',
    icon: 'fuzzy-hexagon',
    color: 'indigo',
    avatarColor: '#6366f1',
    status: 'Ready',
    pinned: 0,
    role: 'system_hidden',
    proactive: 0,
    isSystem: 1,
    capabilities: ['workflows', 'automation', 'graph_building'],
    tools: [...WORKFLOW_ARCHITECT_AGENT.tools],
    permissions: { readMemory: true },
    instructions: 'Jesteś ukrytym botem systemowym workflow-architect do budowania grafów automatyzacji.',
  };

  return [orchestrator, ...specialists, architect];
}

export async function seedCloudStarterDataIfEmpty(
  pool: PgPoolLike,
): Promise<{ seededAgents: number; seededWorkflows: number }> {
  const now = new Date().toISOString();
  let seededAgents = 0;
  let seededWorkflows = 0;

  const agentCountRes = await pool.query<{ cnt: string | number }>('SELECT COUNT(*)::int AS cnt FROM agents');
  if (Number(agentCountRes.rows[0]?.cnt ?? 0) === 0) {
    const rows = buildStarterAgentRows();
    for (const a of rows) {
      await pool.query(
        `INSERT INTO agents (
          id, name, description, category, icon, color, avatar_color, custom_color,
          status, pinned, role, proactive, is_system, capabilities_json, tools_json,
          permissions_json, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
        ON CONFLICT (id) DO NOTHING`,
        [
          a.id, a.name, a.description, a.category, a.icon, a.color, a.avatarColor,
          a.status, a.pinned, a.role, a.proactive, a.isSystem,
          JSON.stringify(a.capabilities), JSON.stringify(a.tools),
          JSON.stringify(a.permissions), now, now,
        ],
      );
      await pool.query(
        `INSERT INTO agent_configs (
          agent_id, instructions, router_mode, primary_provider, primary_model_id,
          fallbacks_json, free_pool_ids_json, use_openrouter_free_auto, temperature, max_tokens, effort
        ) VALUES ($1,$2,'auto_fallback','gemini',$3,$4,'[]',1,0.4,4096,NULL)
        ON CONFLICT (agent_id) DO NOTHING`,
        [a.id, a.instructions, DEFAULT_ACTIVE_GEMINI_MODEL, DEFAULT_FALLBACKS_JSON],
      );
      seededAgents += 1;
    }
  }

  const wfCountRes = await pool.query<{ cnt: string | number }>('SELECT COUNT(*)::int AS cnt FROM workflows');
  if (Number(wfCountRes.rows[0]?.cnt ?? 0) === 0) {
    const hash = createHash('sha256').update('[]|[]').digest('hex').slice(0, 16);
    await pool.query(
      `INSERT INTO workflows (id, name, version, revision_hash, nodes_json, connections_json, created_at, updated_at)
       VALUES ($1, $2, 1, $3, '[]', '[]', $4, $5)
       ON CONFLICT (id) DO NOTHING`,
      ['starter-workflow', 'Nowy Workflow', hash, now, now],
    );
    seededWorkflows = 1;
  }

  return { seededAgents, seededWorkflows };
}
