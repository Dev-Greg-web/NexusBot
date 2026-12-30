import { isCloudPostgresActive } from './cloudDatabase.ts';
import { PgAgentRepository, PgMessageRepository } from './pgCoreRepos.ts';
import type { MessageStatus, StoredAttachmentMeta } from '../repositories/interfaces.ts';
import type { ProviderId } from '../../contracts/types.ts';

export async function isAgentPersistedInCloud(agentId: string): Promise<boolean> {
  if (!isCloudPostgresActive() || !agentId || agentId === 'unknown') return false;
  try {
    return (await new PgAgentRepository().getById(agentId)) !== null;
  } catch {
    return false;
  }
}

export async function appendChatMessageCloudSafe(input: {
  id: string;
  agentId: string;
  chatKey: string;
  role: 'user' | 'assistant';
  content: string;
  provider?: ProviderId;
  modelId?: string;
  fallbackNotice?: string;
  attachments?: StoredAttachmentMeta[];
  error?: boolean;
  status: MessageStatus;
}): Promise<boolean> {
  if (!isCloudPostgresActive()) return false;
  try {
    await new PgMessageRepository().append(input);
    return true;
  } catch (err) {
    console.warn(`[pg-chat-persist] Failed to save ${input.role} message (${input.id}):`, err instanceof Error ? err.message : String(err));
    return false;
  }
}
