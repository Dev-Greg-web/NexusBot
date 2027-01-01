import { cloneBotAiConfig, type ChatAttachment } from '../types/ai';
import type { Bot } from '../types/bot';
import { streamBotChat } from './api';
import { resolveEffectivePrimary } from './chatStreamHelpers';

interface SingleResult {
  botName: string;
  text: string;
  error?: string;
}

interface SingleState {
  botName: string;
  text: string;
  done: boolean;
  error?: string;
}

async function runSingleBot(
  bot: Bot,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  opts: {
    chatKey?: string;
    userMessageId?: string;
    assistantMessageId?: string;
    effectiveModelId?: string | null;
    effectiveEffort?: string | null;
    attachments?: ChatAttachment[];
    temporary: boolean;
    signal?: AbortSignal;
    onDelta?: (text: string) => void;
  },
): Promise<SingleResult> {
  const cfg = cloneBotAiConfig(bot.aiConfig);
  if (!cfg.primary?.modelId?.trim()) {
    cfg.primary = resolveEffectivePrimary(bot, opts.effectiveModelId);
  }
  let text = '';
  let errMsg = '';
  await streamBotChat(
    {
      botId: bot.id,
      botName: bot.name,
      chatKey: opts.chatKey,
      userMessageId: opts.userMessageId,
      assistantMessageId: opts.assistantMessageId,
      temporary: opts.temporary,
      disableAutoTools: true,
      effort: opts.effectiveEffort,
      config: cfg,
      attachments: opts.attachments,
      messages: [
        ...(bot.instructions ? [{ role: 'system' as const, content: bot.instructions }] : []),
        ...messages,
      ],
    },
    (ev) => {
      if (ev.type === 'delta') {
        text = ev.replace ? ev.text : text + ev.text;
        opts.onDelta?.(text);
      } else if (ev.type === 'error') {
        errMsg = ev.message;
      }
    },
    opts.signal,
  );
  if (errMsg && !text.trim()) return { botName: bot.name, text: '', error: errMsg };
  return { botName: bot.name, text: text.trim() || '(brak odpowiedzi)' };
}

/**
 * Runs both bots in parallel (`Promise.allSettled`), renders both full labeled
 * responses with live `Pracuje...` status, forces `temporary: true` for the
 * second bot so its private history stays clean, and appends synthesis.
 */
function dedupeSynthesisText(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned) return '';
  const parts = cleaned.split(/(?=\*\*Zgodne wnioski\*\*|###?\s*Zgodne wnioski)/i);
  if (parts.length <= 2) return cleaned;
  const firstHead = parts[0].trim();
  const seen = new Set<string>();
  const kept: string[] = [];
  if (firstHead) kept.push(firstHead);
  for (let i = 1; i < parts.length; i += 1) {
    const block = parts[i].trim();
    const sig = block.slice(0, 80).toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(sig)) continue;
    seen.add(sig);
    if (kept.length <= (firstHead ? 1 : 0)) kept.push(block);
  }
  return kept.join('\n\n').trim();
}

export async function runDualBotWithSynthesis(opts: {
  bot1: Bot;
  bot2: Bot;
  userText: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  chatKey?: string;
  userMessageId?: string;
  assistantMessageId?: string;
  effectiveModelId?: string | null;
  effectiveEffort?: string | null;
  attachments?: ChatAttachment[];
  temporary?: boolean;
  signal?: AbortSignal;
  onUpdate: (markdown: string) => void;
}): Promise<string> {
  const { bot1, bot2, userText, history, signal, onUpdate } = opts;
  const baseMsgs = [...history, { role: 'user' as const, content: userText }];

  const s1: SingleState = { botName: bot1.name, text: '', done: false };
  const s2: SingleState = { botName: bot2.name, text: '', done: false };
  let lastEmitAt = 0;

  const formatState = (s: SingleState) => {
    if (s.error) return `### ${s.botName}\n\n> ⚠️ Błąd: ${s.error}`;
    if (!s.done) return `### ${s.botName}\n\n${s.text.trim() ? `${s.text.trim()}\n\n*⏳ Pracuje...*` : '*⏳ Pracuje...*'}`;
    return `### ${s.botName}\n\n${s.text.trim() || '(brak odpowiedzi)'}`;
  };

  const renderProgress = (force = false) => {
    const now = Date.now();
    if (!force && now - lastEmitAt < 120) return;
    lastEmitAt = now;
    onUpdate(`${formatState(s1)}\n\n---\n\n${formatState(s2)}`);
  };

  renderProgress(true);

  const [r1, r2] = await Promise.allSettled([
    runSingleBot(bot1, baseMsgs, {
      ...opts,
      chatKey: opts.chatKey,
      userMessageId: opts.userMessageId,
      assistantMessageId: opts.assistantMessageId,
      temporary: Boolean(opts.temporary),
      onDelta: (text) => { s1.text = text; renderProgress(false); },
    }).then((res) => { s1.done = true; s1.text = res.text; s1.error = res.error; renderProgress(true); return res; }),
    runSingleBot(bot2, baseMsgs, {
      ...opts,
      chatKey: undefined,
      userMessageId: undefined,
      assistantMessageId: undefined,
      temporary: true,
      onDelta: (text) => { s2.text = text; renderProgress(false); },
    }).then((res) => { s2.done = true; s2.text = res.text; s2.error = res.error; renderProgress(true); return res; }),
  ]);

  const res1: SingleResult = r1.status === 'fulfilled'
    ? r1.value
    : { botName: bot1.name, text: '', error: r1.reason instanceof Error ? r1.reason.message : 'Błąd bota 1' };
  const res2: SingleResult = r2.status === 'fulfilled'
    ? r2.value
    : { botName: bot2.name, text: '', error: r2.reason instanceof Error ? r2.reason.message : 'Błąd bota 2' };

  const formatBlock = (r: SingleResult) =>
    `### ${r.botName}\n\n${r.error ? `> ⚠️ Błąd: ${r.error}` : r.text}`;

  const combined = `${formatBlock(res1)}\n\n---\n\n${formatBlock(res2)}`;
  onUpdate(`${combined}\n\n---\n\n*⏳ Tworzę syntezę obu botów…*`);

  let synthesis = '';
  try {
    const synthCfg = cloneBotAiConfig(bot1.aiConfig);
    if (!synthCfg.primary?.modelId?.trim()) {
      synthCfg.primary = resolveEffectivePrimary(bot1, opts.effectiveModelId);
    }
    await streamBotChat(
      {
        botId: bot1.id,
        botName: bot1.name,
        chatKey: opts.chatKey,
        temporary: true,
        disableAutoTools: true,
        effort: 'low',
        config: synthCfg,
        messages: [
          {
            role: 'system',
            content: 'Porównaj odpowiedzi dwóch botów po polsku. Zwróć jedną zwięzłą sekcję z trzema punktami: **Zgodne wnioski**, **Różnice**, **Rekomendacja**. Nie powtarzaj sekcji i nie twórz żadnych plików.',
          },
          {
            role: 'user',
            content: `Pytanie: ${userText}\n\nOdpowiedź (${bot1.name}):\n${res1.text || res1.error}\n\nOdpowiedź (${bot2.name}):\n${res2.text || res2.error}`,
          },
        ],
      },
      (ev) => {
        if (ev.type === 'delta') synthesis = ev.replace ? ev.text : synthesis + ev.text;
      },
      signal,
    );
  } catch {
    synthesis = '';
  }

  const dedupedSynthesis = dedupeSynthesisText(synthesis);
  const finalText = dedupedSynthesis
    ? `${combined}\n\n---\n\n### Synteza obu botów\n\n${dedupedSynthesis}`
    : combined;
  onUpdate(finalText);
  return finalText;
}
