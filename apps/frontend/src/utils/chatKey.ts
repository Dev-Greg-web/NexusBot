export function buildDefaultChatKey(botId: string): string {
  return `${botId}::default`;
}

export function buildChatKey(botId: string, modelId?: string | null): string {
  const cleanModel = (modelId ?? '').trim() || 'default';
  return `${botId}::${cleanModel}`;
}

export function createNewThreadChatKey(botId: string): string {
  return `${botId}::t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function extractBotIdFromChatKey(chatKey: string): string {
  const idx = chatKey.indexOf('::');
  return idx >= 0 ? chatKey.slice(0, idx) : chatKey;
}
