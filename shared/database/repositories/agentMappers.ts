import type { ProviderId } from '../../contracts/types.ts';
import type {
  AgentAiConfigRecord,
  AgentRecord,
  ModelRefRecord,
  RouterMode,
} from './interfaces.ts';

export interface JoinedAgentRow {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  color: string;
  avatar_color: string | null;
  custom_color: string | null;
  status: string;
  pinned: number;
  role?: string | null;
  is_system?: number | null;
  proactive?: number | null;
  capabilities_json?: string | null;
  tools_json?: string | null;
  permissions_json?: string | null;
  created_at: string;
  updated_at: string;
  instructions: string | null;
  router_mode: string | null;
  primary_provider: string | null;
  primary_model_id: string | null;
  fallbacks_json: string | null;
  free_pool_ids_json: string | null;
  use_openrouter_free_auto: number | null;
  temperature: number | null;
  max_tokens: number | null;
  effort: string | null;
}

export const VALID_PROVIDERS = new Set<string>(['gemini', 'openrouter', 'antigravity']);
export const VALID_MODES = new Set<string>(['manual', 'auto_fallback', 'free_pool']);
export const VALID_STATUSES = new Set<string>(['Ready', 'Draft', 'Paused']);

function safeParseArray<T>(raw: string | null): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function safeParseObject(raw?: string | null): Record<string, boolean> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, boolean>)
      : {};
  } catch {
    return {};
  }
}

export function normalizeAiConfig(raw?: Partial<AgentAiConfigRecord> | null): AgentAiConfigRecord {
  const mode: RouterMode =
    raw?.mode && VALID_MODES.has(raw.mode) ? (raw.mode as RouterMode) : 'manual';
  const primary =
    raw?.primary && VALID_PROVIDERS.has(raw.primary.provider) && typeof raw.primary.modelId === 'string'
      ? { provider: raw.primary.provider, modelId: raw.primary.modelId }
      : null;
  const fallbacks: ModelRefRecord[] = Array.isArray(raw?.fallbacks)
    ? raw.fallbacks.filter((f) => f && VALID_PROVIDERS.has(f.provider) && typeof f.modelId === 'string')
    : [];
  const freePoolIds = Array.isArray(raw?.freePoolIds)
    ? raw.freePoolIds.filter((id): id is string => typeof id === 'string')
    : [];
  const temp =
    typeof raw?.params?.temperature === 'number' && Number.isFinite(raw.params.temperature)
      ? Math.min(2, Math.max(0, raw.params.temperature))
      : 0.7;
  const maxTokens =
    typeof raw?.params?.maxTokens === 'number' && Number.isFinite(raw.params.maxTokens)
      ? Math.min(65536, Math.max(128, Math.round(raw.params.maxTokens)))
      : 2048;

  return {
    mode,
    primary,
    fallbacks,
    freePoolIds,
    useOpenRouterFreeAuto: Boolean(raw?.useOpenRouterFreeAuto),
    params: { temperature: temp, maxTokens },
    effort: typeof raw?.effort === 'string' ? raw.effort : null,
  };
}

export function rowToAgent(row: JoinedAgentRow): AgentRecord {
  const status = VALID_STATUSES.has(row.status) ? (row.status as AgentRecord['status']) : 'Ready';
  const primary =
    row.primary_provider && VALID_PROVIDERS.has(row.primary_provider) && row.primary_model_id
      ? { provider: row.primary_provider as ProviderId, modelId: row.primary_model_id }
      : null;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category,
    icon: row.icon,
    color: row.color,
    avatarColor: row.avatar_color ?? undefined,
    customColor: row.custom_color ?? undefined,
    instructions: row.instructions ?? '',
    aiConfig: normalizeAiConfig({
      mode: (row.router_mode as RouterMode) ?? 'manual',
      primary,
      fallbacks: safeParseArray<ModelRefRecord>(row.fallbacks_json),
      freePoolIds: safeParseArray<string>(row.free_pool_ids_json),
      useOpenRouterFreeAuto: Boolean(row.use_openrouter_free_auto),
      params: {
        temperature: row.temperature ?? 0.7,
        maxTokens: row.max_tokens ?? 2048,
      },
      effort: row.effort,
    }),
    status,
    pinned: Boolean(row.pinned),
    role:
      row.role === 'system_orchestrator' || row.id === 'nexus-orchestrator'
        ? 'system_orchestrator'
        : row.role === 'system_hidden'
          ? 'system_hidden'
          : row.role === 'orchestrator' || row.name.toLowerCase().includes('nexus core')
            ? 'orchestrator'
            : 'specialist',
    isSystem: Boolean(row.is_system) || row.id === 'nexus-orchestrator',
    proactive: row.proactive !== 0,
    capabilities: safeParseArray<string>(row.capabilities_json ?? null),
    tools: safeParseArray<string>(row.tools_json ?? null),
    permissions: safeParseObject(row.permissions_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}


