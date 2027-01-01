import type { ChatMessage } from '../../shared/providers/streamers.ts';
import type { LIVE_GROQ_TOOLS } from './groqLiveTools.ts';

export type OpenAiToolDef = (typeof LIVE_GROQ_TOOLS)[number];
export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
}

/**
 * Converts OpenAI-style tool definitions to Gemini REST FunctionDeclarations.
 * Omits `parameters` when `properties` is empty (Gemini REST rejects `properties: {}` with HTTP 400).
 */
export function toGeminiFunctionDeclarations(tools: readonly OpenAiToolDef[]): GeminiFunctionDeclaration[] {
  return tools.map((t) => {
    const params = t.function.parameters as unknown as { properties?: Record<string, unknown> } | undefined;
    const hasProps = params?.properties && Object.keys(params.properties).length > 0;
    return hasProps
      ? { name: t.function.name, description: t.function.description, parameters: params as unknown as Record<string, unknown> }
      : { name: t.function.name, description: t.function.description };
  });
}

export function convertMessagesToGeminiContents(messages: ChatMessage[]): {
  systemInstruction?: { parts: Array<{ text: string }> };
  contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }>;
} {
  const sysText = messages.filter((m) => m.role === 'system').map((m) => m.content).filter(Boolean).join('\n\n');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: (m.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
      parts: [{ text: m.content }] as Array<Record<string, unknown>>,
    }));
  return { ...(sysText ? { systemInstruction: { parts: [{ text: sysText }] } } : {}), contents };
}

export function formatExecuteOnlyReply(ok: boolean, summary: string): string {
  if (ok) return 'Gotowe.';
  const clean = summary
    .replace(/\nWidoczne elementy:[\s\S]*$/i, '')
    .split('\n')[0]
    ?.replace(/^Błąd:\s*/i, '')
    .replace(/\.$/, '')
    .trim();
  return `Błąd: ${clean || 'operacja nie powiodła się'}.`;
}

export function injectOfflineContext(messages: ChatMessage[], offlineErrorContext?: string): ChatMessage[] {
  if (!offlineErrorContext?.trim()) return messages;
  const note = `${offlineErrorContext.trim()}\nDobierz inne narzędzie (np. browser_read_page, visual_click, desktop_click_text) — nie powtarzaj tego samego błędu.`;
  const idx = messages.findIndex((m) => m.role === 'system');
  if (idx === -1) return [{ role: 'system', content: note }, ...messages];
  return messages.map((m, i) => (i === idx ? { ...m, content: `${m.content}\n\n${note}` } : m));
}
