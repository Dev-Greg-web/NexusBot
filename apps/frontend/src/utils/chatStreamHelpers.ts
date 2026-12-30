import type { ChatMessage, ModelRef, RouterStreamEvent } from '../types/ai';
import type { Bot } from '../types/bot';

export function makeMsgId(p: string): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `${p}-${crypto.randomUUID()}`
    : `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function resolveEffectivePrimary(bot: Bot, fallbackModelId?: string | null): ModelRef {
  if (bot.aiConfig?.primary?.modelId?.trim()) {
    return { provider: bot.aiConfig.primary.provider, modelId: bot.aiConfig.primary.modelId.trim() };
  }
  const id = fallbackModelId?.trim();
  if (id) return { provider: id.toLowerCase().startsWith('gemini') ? 'gemini' : 'openrouter', modelId: id };
  return { provider: 'openrouter', modelId: 'openrouter/free' };
}

export interface StreamOutcomeState {
  receivedDone: boolean;
  streamInterrupted: boolean;
  streamHadError: boolean;
  presCreateFailed: boolean;
  lastPresCreateError: string;
}

export function shouldPlaySuccessChime(state: StreamOutcomeState, aborted: boolean): boolean {
  return (
    state.receivedDone &&
    !state.streamInterrupted &&
    !state.streamHadError &&
    !state.presCreateFailed &&
    !aborted
  );
}

export function applyDeltaToMessage(m: ChatMessage, text: string, replace?: boolean): ChatMessage {
  return { ...m, content: replace ? text : m.content + text };
}

export function applyErrorToMessage(m: ChatMessage, message: string): ChatMessage {
  return {
    ...m,
    content: m.content.trim() ? `${m.content}\n\n${message}` : message,
    error: true,
  };
}

export function isInterruptedDoneEvent(event: RouterStreamEvent): boolean {
  return event.type === 'done' && event.finishReason === 'interrupted';
}
