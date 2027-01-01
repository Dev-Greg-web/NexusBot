import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChatMessage } from '../types/ai';
import {
  compactThreadApi,
  fetchCompactionStatus,
  type CompactionCheckpoint,
  type CompactionSettings,
} from '../utils/compactionApi';

function estimateClientTokens(text: string): number {
  const s = String(text ?? '');
  return s ? Math.max(1, Math.ceil(s.length / 3.8)) : 0;
}

function estimateWindow(modelId: string | null, hardLimit: number | null): number {
  const raw = String(modelId ?? '').toLowerCase();
  let win = 32_000;
  if (raw.includes('groq') || raw.includes('gpt-oss-120b') || raw.includes('llama-3.1-8b')) win = 6_500;
  else if (raw.includes('ollama') || raw.includes('qwen3:4b')) win = 8_192;
  else if (raw.includes('gemini')) win = 128_000;
  else if (raw.includes('openrouter/free')) win = 16_000;
  return hardLimit && hardLimit >= 1024 ? Math.min(win, hardLimit) : win;
}

export function useChatCompaction(opts: {
  botId: string | null;
  chatKey: string | null;
  modelId: string | null;
  messages: ChatMessage[];
}) {
  const [settings, setSettings] = useState<CompactionSettings>({
    autoCompactEnabled: true,
    autoCompactThresholdPct: 75,
    hardTokenLimit: null,
  });
  const [checkpoint, setCheckpoint] = useState<CompactionCheckpoint | null>(null);
  const [isCompacting, setIsCompacting] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);

  const effectiveChatKey = opts.chatKey || (opts.botId ? `${opts.botId}::default` : '');

  useEffect(() => {
    if (!effectiveChatKey) return;
    let active = true;
    void fetchCompactionStatus(effectiveChatKey, opts.modelId)
      .then((res) => {
        if (!active) return;
        setSettings(res.settings);
        setCheckpoint(res.checkpoint);
        setWarning(
          res.checkpoint?.paused
            ? 'Kompakcja nie zmniejsza już tego czatu — rozpocznij nowy czat, aby zachować pełną jakość i limity.'
            : null,
        );
      })
      .catch(() => {});
    return () => { active = false; };
  }, [effectiveChatKey, opts.modelId]);

  useEffect(() => {
    if (!effectiveChatKey) return;
    const onCompaction = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        chatKey?: string;
        checkpoint?: CompactionCheckpoint | null;
        warning?: string | null;
      }>).detail;
      if (!detail || detail.chatKey !== effectiveChatKey) return;
      if (detail.checkpoint) setCheckpoint(detail.checkpoint);
      setWarning(detail.warning ?? null);
    };
    window.addEventListener('nexus:chat-compaction', onCompaction);
    return () => window.removeEventListener('nexus:chat-compaction', onCompaction);
  }, [effectiveChatKey]);

  const estimatedTokens = useMemo(() => {
    if (checkpoint && checkpoint.summary.trim()) {
      const idx = opts.messages.findIndex((m) => m.id === checkpoint.lastMessageId);
      const tail = idx >= 0 ? opts.messages.slice(idx + 1) : opts.messages;
      return estimateClientTokens(checkpoint.summary) + tail.reduce((acc, m) => acc + 4 + estimateClientTokens(m.content), 0);
    }
    return opts.messages.reduce((acc, m) => acc + 4 + estimateClientTokens(m.content), 0);
  }, [opts.messages, checkpoint]);

  const contextWindow = useMemo(
    () => estimateWindow(opts.modelId, settings.hardTokenLimit),
    [opts.modelId, settings.hardTokenLimit],
  );

  const compactNow = useCallback(async () => {
    if (!opts.botId || !effectiveChatKey || isCompacting) return;
    setIsCompacting(true);
    setWarning(null);
    try {
      const res = await compactThreadApi({
        threadId: effectiveChatKey,
        agentId: opts.botId,
        chatKey: effectiveChatKey,
        modelId: opts.modelId,
        force: true,
        messages: opts.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
        })),
      });
      if (res.checkpoint) setCheckpoint(res.checkpoint);
      setSettings(res.settings);
      if (res.warning) setWarning(res.warning);
      else if (res.reason === 'not_enough_messages') {
        setWarning('Za mało wiadomości do kompakcji (wymagane > 6).');
      }
    } catch {
      setWarning('Nie udało się skompaktować kontekstu.');
    } finally {
      setIsCompacting(false);
    }
  }, [opts.botId, effectiveChatKey, opts.modelId, opts.messages, isCompacting]);

  return {
    settings,
    checkpoint,
    estimatedTokens,
    contextWindow,
    isCompacting,
    warning,
    compactNow,
  };
}
