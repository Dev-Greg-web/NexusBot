import type { DatabaseSync } from 'node:sqlite';
import {
  buildCompactedPromptMessages,
  compactMessagesContext,
  estimateMessagesTokens,
  getCompactionCheckpoint,
  getCompactionSettings,
  resolveContextWindow,
  type CompactionCheckpoint,
  type CompactionMessage,
  type CompactionResult,
} from '../../../modules/chat/contextCompaction.ts';
import { routeChatStream, type RouteRequest } from '../../../modules/router/router.ts';

export interface ChatCompactionEventPayload {
  type: 'compaction';
  checkpoint: CompactionCheckpoint | null;
  tokensBefore: number;
  tokensAfter: number;
  savedTokens: number;
  reductionPct: number;
  paused: boolean;
  warning: string | null;
  estimatedTokens: number;
  contextWindow: number;
}

export type ChatCompactionSummarizer = (
  older: CompactionMessage[],
  previousSummary: string | null,
) => Promise<string>;

function buildSummarizerPrompt(older: CompactionMessage[], previousSummary: string | null): string {
  const transcript = older
    .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 1200)}`)
    .join('\n\n')
    .slice(0, 12_000);
  return [
    'Streść wcześniejszą część rozmowy w tym samym języku, w którym rozmawiał użytkownik.',
    'Zachowaj zwięźle: kluczowe decyzje, fakty, ścieżki plików oraz otwarte zadania.',
    'Bez zbędnego wstępu, maksymalnie 10 krótkich punktów.',
    previousSummary ? `Poprzednie podsumowanie:\n${previousSummary}` : '',
    `Fragment do streszczenia:\n${transcript}`,
  ].filter(Boolean).join('\n\n');
}

function defaultSummarizer(agentId: string, signal?: AbortSignal): ChatCompactionSummarizer {
  return async (older, previousSummary) => {
    const prompt = buildSummarizerPrompt(older, previousSummary);
    try {
      let text = '';
      await routeChatStream(
        {
          botId: agentId,
          botName: 'NEXUS Compactor',
          mode: 'free_pool',
          primary: null,
          fallbacks: [],
          freePoolIds: [],
          useOpenRouterFreeAuto: true,
          messages: [{ role: 'user', content: prompt }],
          params: { temperature: 0.2, maxTokens: 600 },
        },
        (ev) => {
          if (ev.type === 'delta' && ev.text) text += ev.text;
        },
        signal,
      );
      return text.trim();
    } catch {
      return '';
    }
  };
}

function toCompactionMessages(messages: RouteRequest['messages']): CompactionMessage[] {
  return messages.map((m) => {
    const maybeId = (m as { id?: unknown }).id;
    return {
      ...(typeof maybeId === 'string' && maybeId.trim() ? { id: maybeId.trim() } : {}),
      role: m.role === 'system' || m.role === 'assistant' ? m.role : 'user',
      content: typeof m.content === 'string' ? m.content : '',
    };
  });
}

function toRouteMessages(messages: CompactionMessage[]): RouteRequest['messages'] {
  return messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));
}

export async function maybeAutoCompactForChat(opts: {
  db: DatabaseSync;
  chatKey: string;
  agentId: string;
  modelId?: string | null;
  messages: RouteRequest['messages'];
  emitCompaction?: (payload: ChatCompactionEventPayload) => void;
  summarizer?: ChatCompactionSummarizer;
  keepRecent?: number;
  signal?: AbortSignal;
}): Promise<{
  messages: RouteRequest['messages'];
  checkpoint: CompactionCheckpoint | null;
  compactionResult: CompactionResult | null;
}> {
  const settings = getCompactionSettings(opts.db);
  const compMessages = toCompactionMessages(opts.messages);
  let checkpoint = getCompactionCheckpoint(opts.db, opts.chatKey);
  const contextWindow = resolveContextWindow(opts.modelId, settings.hardTokenLimit);

  const activePromptBefore = buildCompactedPromptMessages(compMessages, checkpoint);
  const estimatedBefore = estimateMessagesTokens(activePromptBefore);
  const thresholdTokens = Math.floor(contextWindow * (settings.autoCompactThresholdPct / 100));

  let compactionResult: CompactionResult | null = null;
  if (settings.autoCompactEnabled && !checkpoint?.paused && estimatedBefore >= thresholdTokens) {
    compactionResult = await compactMessagesContext({
      db: opts.db,
      chatKey: opts.chatKey,
      agentId: opts.agentId,
      messages: compMessages,
      keepRecent: opts.keepRecent ?? 6,
      force: false,
      summarizer: opts.summarizer ?? defaultSummarizer(opts.agentId, opts.signal),
    });
    if (compactionResult.checkpoint) checkpoint = compactionResult.checkpoint;
    if (compactionResult.compacted && opts.emitCompaction) {
      const afterPrompt = buildCompactedPromptMessages(compMessages, checkpoint);
      opts.emitCompaction({
        type: 'compaction',
        checkpoint,
        tokensBefore: compactionResult.tokensBefore,
        tokensAfter: compactionResult.tokensAfter,
        savedTokens: compactionResult.savedTokens,
        reductionPct: compactionResult.reductionPct,
        paused: compactionResult.paused,
        warning: compactionResult.warning,
        estimatedTokens: estimateMessagesTokens(afterPrompt),
        contextWindow,
      });
    }
  }

  const finalPrompt = buildCompactedPromptMessages(compMessages, checkpoint);
  return {
    messages: toRouteMessages(finalPrompt),
    checkpoint,
    compactionResult,
  };
}
