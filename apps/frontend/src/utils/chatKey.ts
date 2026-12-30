export function buildChatKey(botId: string, modelId?: string | null): string {
  const cleanModel = (modelId ?? '').trim() || 'default';
  return `${botId}::${cleanModel}`;
}

export function createNewThreadChatKey(botId: string, modelId?: string | null): string {
  return `${buildChatKey(botId, modelId)}::t-${Date.now().toString(36)}`;
}

export function extractBotIdFromChatKey(chatKey: string): string {
  const idx = chatKey.indexOf('::');
  return idx >= 0 ? chatKey.slice(0, idx) : chatKey;
}
