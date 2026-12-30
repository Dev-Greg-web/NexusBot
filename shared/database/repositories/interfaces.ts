import type { ProviderId } from '../../contracts/types.ts';

export type RouterMode = 'manual' | 'auto_fallback' | 'free_pool';
export type MessageStatus = 'completed' | 'aborted' | 'error' | 'awaiting_user' | 'cancelled' | 'running';

export interface ModelRefRecord {
  provider: ProviderId;
  modelId: string;
}

export interface AgentAiConfigRecord {
  mode: RouterMode;
  primary: ModelRefRecord | null;
  fallbacks: ModelRefRecord[];
  freePoolIds: string[];
  useOpenRouterFreeAuto: boolean;
  params: {
    temperature: number;
    maxTokens: number;
  };
  effort?: string | null;
}

export type AgentRole = 'system_orchestrator' | 'system_hidden' | 'orchestrator' | 'specialist';

export interface AgentRecord {
  id: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  color: string;
  avatarColor?: string;
  customColor?: string;
  instructions: string;
  aiConfig: AgentAiConfigRecord;
  role?: AgentRole;
  isSystem?: boolean;
  proactive?: boolean;
  capabilities?: string[];
  tools?: string[];
  permissions?: Record<string, boolean>;
  status: 'Ready' | 'Draft' | 'Paused';
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StoredAttachmentMeta {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  kind: 'text' | 'image' | 'binary';
}

export interface StoredChatMessage {
  id: string;
  agentId: string;
  chatKey?: string;
  seq: number;
  role: 'user' | 'assistant';
  content: string;
  provider?: ProviderId;
  modelId?: string;
  fallbackNotice?: string;
  attachments?: StoredAttachmentMeta[];
  error?: boolean;
  status: MessageStatus;
  createdAt: string;
}

export interface RouterSettingsRecord {
  defaultMode: RouterMode;
  maxAttempts: number;
  cooldownSeconds: number;
  requestTimeoutMs: number;
}

export interface CooldownRecord {
  key: string;
  until: number;
  reason: string;
}

export interface FallbackHistoryRecord {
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

export interface ImportLocalStoragePayload {
  bots: unknown[];
  messagesByBot?: Record<string, unknown[]>;
}

export interface ImportReport {
  importedAgents: number;
  skippedAgents: number;
  importedMessages: number;
  skippedMessages: number;
  errors: string[];
}

export interface IAgentRepository {
  list(): AgentRecord[];
  getById(id: string): AgentRecord | null;
  create(input: Partial<AgentRecord>): AgentRecord;
  update(id: string, patch: Partial<AgentRecord>): AgentRecord | null;
  delete(id: string): boolean;
  importBatch(payload: ImportLocalStoragePayload): ImportReport;
}

export interface IMessageRepository {
  listByAgent(agentId: string, limit?: number, chatKey?: string): StoredChatMessage[];
  append(msg: Omit<StoredChatMessage, 'seq'>): StoredChatMessage;
  updateById(
    id: string,
    patch: Partial<
      Pick<StoredChatMessage, 'content' | 'provider' | 'modelId' | 'fallbackNotice' | 'error' | 'status'>
    >,
  ): StoredChatMessage | null;
  clearByAgent(agentId: string, chatKey?: string): number;
  deleteById(agentId: string, messageId: string): boolean;
}

export interface IRouterStateRepository {
  getSettings(): RouterSettingsRecord;
  updateSettings(patch: Partial<RouterSettingsRecord>): RouterSettingsRecord;
  isOnCooldown(key: string): boolean;
  markCooldown(key: string, reason: string, cooldownSeconds: number): void;
  getActiveCooldowns(): CooldownRecord[];
  recordFallback(entry: Omit<FallbackHistoryRecord, 'id' | 'timestamp'>): void;
  getFallbackHistory(): FallbackHistoryRecord[];
  clearFallbackHistory(): void;
}


