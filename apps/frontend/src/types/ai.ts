import type { ThinkingStep } from './thinking';

export type ProviderId = 'gemini' | 'groq' | 'openrouter' | 'antigravity' | 'ollama';
export type ConnectionState = 'connected' | 'not_connected' | 'error';
export type RouterMode = 'manual' | 'auto_fallback' | 'free_pool';

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  authMethod: string;
  status: ConnectionState;
  configured: boolean;
  source: 'vault' | 'env' | 'cli' | 'none';
  last4?: string;
  message?: string;
  modelCount?: number;
}

export type KeyStatus = 'active' | 'cooldown' | 'invalid';

export interface ApiKeyMeta {
  id: string;
  label: string;
  maskedKey: string;
  enabled: boolean;
  priority: number;
  status: KeyStatus;
  cooldownUntil: number | null;
  lastError: string | null;
  lastUsedAt: string | null;
}

export interface AgyQuotaSettings {
  enabled: boolean;
  prioritizeAgyBeforeApi: boolean;
  preferredModel: string;
  maxRequestsPerHour: number;
  maxRequestsPerDay: number;
  cooldownMinutesOnLimit: number;
}

export interface AgyQuotaStatus {
  settings: AgyQuotaSettings;
  usage: {
    hourKey: string;
    hourCount: number;
    dayKey: string;
    dayCount: number;
  };
  cooldownUntil: number | null;
  lastError: string | null;
  blockedReason: string | null;
  cloudMode: boolean;
}

export interface TestConnectionResult {
  ok: boolean;
  message: string;
  latencyMs: number;
  modelCount?: number;
  label?: string;
  limitRemaining?: number | null;
}

export interface CatalogModel {
  provider: ProviderId;
  id: string;
  displayName: string;
  pricingInput: number | null;
  pricingOutput: number | null;
  isFree: boolean;
  available: boolean;
  supportsStreaming: boolean;
  contextLength?: number;
  capabilities: string[];
  inputModalities?: string[];
  outputModalities?: string[];
  supportedGenerationMethods?: string[];
}

export interface ModelRef {
  provider: ProviderId;
  modelId: string;
}

export interface GenerationParams {
  temperature: number;
  maxTokens: number;
}

export const MIN_MAX_TOKENS = 128;
export const MAX_MAX_TOKENS = 65_536;

export interface BotAiConfig {
  mode: RouterMode;
  primary: ModelRef | null;
  fallbacks: ModelRef[];
  freePoolIds: string[];
  useOpenRouterFreeAuto: boolean;
  params: GenerationParams;
  effort?: string | null;
}

export function createDefaultBotAiConfig(): BotAiConfig {
  return {
    mode: 'manual',
    primary: null,
    fallbacks: [],
    freePoolIds: [],
    useOpenRouterFreeAuto: false,
    params: {
      temperature: 0.7,
      maxTokens: 2048,
    },
  };
}

export function cloneBotAiConfig(cfg?: Partial<BotAiConfig> | null): BotAiConfig {
  const base = createDefaultBotAiConfig();
  if (!cfg) return base;
  const mode: RouterMode =
    cfg.mode === 'auto_fallback' || cfg.mode === 'free_pool' ? cfg.mode : 'manual';
  return {
    mode,
    primary: cfg.primary ? { provider: cfg.primary.provider, modelId: cfg.primary.modelId } : null,
    fallbacks: Array.isArray(cfg.fallbacks)
      ? cfg.fallbacks.map((f) => ({ provider: f.provider, modelId: f.modelId }))
      : [],
    freePoolIds: Array.isArray(cfg.freePoolIds) ? [...cfg.freePoolIds] : [],
    useOpenRouterFreeAuto: Boolean(cfg.useOpenRouterFreeAuto),
    params: {
      temperature:
        typeof cfg.params?.temperature === 'number' && Number.isFinite(cfg.params.temperature)
          ? Math.min(2, Math.max(0, cfg.params.temperature))
          : base.params.temperature,
      maxTokens:
        typeof cfg.params?.maxTokens === 'number' && Number.isFinite(cfg.params.maxTokens)
          ? Math.min(MAX_MAX_TOKENS, Math.max(MIN_MAX_TOKENS, Math.round(cfg.params.maxTokens)))
          : base.params.maxTokens,
    },
    ...(cfg.effort !== undefined ? { effort: typeof cfg.effort === 'string' ? cfg.effort : null } : {}),
  };
}

export interface ChatAttachmentMeta {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  kind: 'text' | 'image' | 'binary';
}

export interface ChatAttachment extends ChatAttachmentMeta {
  textContent?: string;
  dataUrl?: string;
}

export interface DelegationRecord {
  id: string;
  fromBotId: string;
  fromBotName: string;
  targetBotId: string;
  targetBotName: string;
  task: string;
  status: 'working' | 'done' | 'error';
  result?: string;
  error?: string;
  depth: number;
}

export type MessageStatus = 'completed' | 'aborted' | 'error' | 'awaiting_user' | 'cancelled' | 'running';

export interface ArtifactConfigPayload {
  topic: string;
  format: 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'html' | 'md';
  language?: string;
  targetPages?: number;
  includeSources?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  provider?: ProviderId;
  modelId?: string;
  fallbackNotice?: string;
  attachments?: ChatAttachmentMeta[];
  delegations?: DelegationRecord[];
  error?: boolean;
  status?: MessageStatus;
  artifactConfig?: ArtifactConfigPayload;
  artifactActionState?: 'pending' | 'cancelled' | 'running' | 'generated';
  artifactProgress?: { phase: string; detail: string };
  steps?: ThinkingStep[];
  reasoning_content?: string;
  thoughts?: string;
}

export interface RouterSettings {
  defaultMode: RouterMode;
  maxAttempts: number;
  cooldownSeconds: number;
  requestTimeoutMs: number;
}

export interface FallbackHistoryEntry {
  id: string;
  timestamp: string;
  botId: string;
  botName: string;
  fromModel: string;
  toModel: string;
  provider: ProviderId;
  reason: string;
  status: 'success' | 'failed';
}

export type RouterStreamEvent =
  | { type: 'phase'; phase: 'WAITING_FOR_PROVIDER' | 'PROVIDER_TIMEOUT' | 'RECOVERING' | 'FALLBACK_ACTIVE'; provider: ProviderId; modelId: string }
  | { type: 'meta'; provider: ProviderId; modelId: string; mode: RouterMode }
  | { type: 'fallback'; fromModel: string; toModel: string; provider: ProviderId; reason: string }
  | { type: 'provider_attempt'; status: 'started' | 'completed' | 'failed'; provider: ProviderId; modelId: string; executionId: string; attempt: number; startTime: string; endTime?: string; durationMs?: number; finishReason?: string; errorCategory?: string; httpStatus?: number; safeErrorMessage?: string }
  | { type: 'tool_step'; step: ThinkingStep }
  | { type: 'delegation'; delegation: DelegationRecord }
  | { type: 'artifact_config_required'; config: ArtifactConfigPayload }
  | {
      type: 'compaction';
      checkpoint: {
        chatKey: string;
        agentId: string;
        lastMessageId: string;
        summary: string;
        tokensBefore: number;
        tokensAfter: number;
        failedAttempts: number;
        paused: boolean;
        updatedAt: string;
      } | null;
      tokensBefore: number;
      tokensAfter: number;
      savedTokens: number;
      reductionPct: number;
      paused: boolean;
      warning: string | null;
      estimatedTokens: number;
      contextWindow: number;
    }
  | { type: 'delta'; text: string; replace?: boolean }
  | { type: 'done'; provider: ProviderId; modelId: string; finishReason?: string; completionState?: string }
  | { type: 'error'; message: string };
