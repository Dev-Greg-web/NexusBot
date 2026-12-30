import type { DatabaseSync } from 'node:sqlite';

const deletedThreadAt = new Map<string, number>();
const deletedMessageIds = new Set<string>();
const MAX_WATERMARKS = 500;

function pruneMap<K>(map: Map<K, number>): void {
  while (map.size > MAX_WATERMARKS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export function markThreadDeleted(agentId: string, chatKey?: string): void {
  const key = chatKey ? `${agentId}\u0000${chatKey}` : `${agentId}\u0000*`;
  deletedThreadAt.set(key, Date.now());
  pruneMap(deletedThreadAt);
}

export function markMessageDeleted(messageId: string): void {
  deletedMessageIds.add(messageId);
  while (deletedMessageIds.size > MAX_WATERMARKS) {
    const oldest = deletedMessageIds.values().next().value;
    if (oldest === undefined) break;
    deletedMessageIds.delete(oldest);
  }
}

export function canPersistAssistantMessage(params: {
  db: DatabaseSync;
  agentId: string;
  chatKey: string;
  userMessageId?: string;
  assistantMessageId: string;
  startedAtMs: number;
}): boolean {
  const { db, agentId, chatKey, userMessageId, assistantMessageId, startedAtMs } = params;
  if (deletedMessageIds.has(assistantMessageId)) return false;
  if (userMessageId && deletedMessageIds.has(userMessageId)) return false;
  const threadDel = deletedThreadAt.get(`${agentId}\u0000${chatKey}`) ?? 0;
  const allDel = deletedThreadAt.get(`${agentId}\u0000*`) ?? 0;
  if (Math.max(threadDel, allDel) >= startedAtMs) return false;
  if (userMessageId) {
    try {
      const exists = db.prepare('SELECT 1 FROM chat_messages WHERE id = ? LIMIT 1').get(userMessageId);
      if (!exists) return false;
    } catch {
      return false;
    }
  }
  return true;
}

