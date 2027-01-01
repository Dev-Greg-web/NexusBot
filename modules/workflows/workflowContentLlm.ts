import { runHedgedStream } from '../router/hedgedStream.ts';
import { rankCandidates } from '../router/providerHealthRanker.ts';
import { buildFastDefaultCandidates } from '../router/routerCandidates.ts';
import { routeChatStream, type ModelRef } from '../router/router.ts';

export function buildDefaultHedgeCandidates(): ModelRef[] {
  return rankCandidates(buildFastDefaultCandidates());
}

export async function runHedgedRouterText(opts: {
  botId: string;
  botName: string;
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  effort?: 'low' | 'medium' | 'high';
  candidates?: ModelRef[];
  timeoutMs?: number;
  hedgeDelayMs?: number;
  signal?: AbortSignal;
}): Promise<{ ok: true; text: string; provider: string; modelId: string } | { ok: false; error: string }> {
  const pool = rankCandidates(opts.candidates?.length ? opts.candidates : buildDefaultHedgeCandidates());
  const timeoutCtrl = new AbortController();
  const timer = opts.timeoutMs
    ? setTimeout(() => timeoutCtrl.abort(new Error(`Timeout after ${opts.timeoutMs}ms`)), opts.timeoutMs)
    : null;
  timer?.unref?.();

  const onExtAbort = () => timeoutCtrl.abort();
  opts.signal?.addEventListener('abort', onExtAbort, { once: true });

  const messages = [
    ...(opts.systemPrompt ? [{ role: 'system' as const, content: opts.systemPrompt }] : []),
    { role: 'user' as const, content: opts.userPrompt },
  ];

  try {
    let finalText = '';
    const hedged = await runHedgedStream({
      candidates: pool,
      hedgeDelayMs: opts.hedgeDelayMs ?? 4500,
      externalSignal: timeoutCtrl.signal,
      onDelta: (chunk) => {
        finalText += chunk;
      },
      runCandidate: async (candidate, sig, onFirstToken) => {
        let localText = '';
        let errMsg = '';
        await routeChatStream(
          {
            botId: opts.botId,
            botName: opts.botName,
            mode: 'auto_fallback',
            primary: candidate,
            fallbacks: [],
            freePoolIds: [],
            useOpenRouterFreeAuto: true,
            params: {
              temperature: opts.temperature ?? 0.3,
              maxTokens: opts.maxTokens ?? 4096,
              effort: opts.effort ?? 'low',
            },
            messages,
          },
          (ev) => {
            if (ev.type === 'delta') {
              if (ev.replace) localText = ev.text;
              else {
                localText += ev.text;
                onFirstToken(ev.text);
              }
            }
            if (ev.type === 'error') errMsg = ev.message;
          },
          sig,
        );
        if (errMsg && !localText.trim()) throw new Error(errMsg);
        if (!localText.trim()) throw new Error(`Empty response from ${candidate.provider}/${candidate.modelId}`);
        return localText;
      },
    });
    return {
      ok: true,
      text: finalText || hedged.result,
      provider: hedged.winner.provider,
      modelId: hedged.winner.modelId,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'All hedged LLM candidates failed.' };
  } finally {
    if (timer) clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onExtAbort);
  }
}
