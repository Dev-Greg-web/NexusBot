import type { ProviderId } from '../../shared/contracts/types.ts';
import { classifyHealthErrorCategory, recordAttempt } from './providerHealthRanker.ts';

export interface HedgedCandidate {
  provider: ProviderId;
  modelId: string;
}

export interface HedgedRunOptions<T extends HedgedCandidate, R> {
  candidates: T[];
  hedgeDelayMs?: number;
  externalSignal?: AbortSignal;
  runCandidate: (
    candidate: T,
    signal: AbortSignal,
    onFirstToken: (chunk: string) => void,
  ) => Promise<R>;
  onDelta: (chunk: string, winner: T) => void;
}

export interface HedgedRunResult<T extends HedgedCandidate, R> {
  winner: T;
  result: R;
  ttftMs: number;
  hedged: boolean;
}

/**
 * Picks up to 2 candidates from distinct providers/families so speculative
 * hedging doesn't double-hit the same failing backend.
 */
export function selectDiverseHedgePair<T extends HedgedCandidate>(candidates: T[]): T[] {
  if (candidates.length === 0) return [];
  const first = candidates[0];
  const second =
    candidates.find((c) => c.provider !== first.provider) ??
    candidates.find((c) => c.modelId !== first.modelId);
  return second ? [first, second] : [first];
}

export async function runHedgedStream<T extends HedgedCandidate, R>(
  opts: HedgedRunOptions<T, R>,
): Promise<HedgedRunResult<T, R>> {
  const pair = selectDiverseHedgePair(opts.candidates);
  if (pair.length === 0) {
    throw new Error('No candidates available for hedged stream.');
  }

  const hedgeDelayMs = opts.hedgeDelayMs ?? 4500;
  const controllers = pair.map(() => new AbortController());
  const startedAt = new Map<number, number>();
  const buffered: string[][] = pair.map(() => []);
  let winnerIdx: number | null = null;
  let winnerTtftMs = 0;
  let secondStarted = false;
  let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
  let failedCount = 0;
  let lastError: unknown = null;

  const onExternalAbort = () => {
    for (const c of controllers) c.abort();
  };
  opts.externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  const abortOthers = (keepIdx: number) => {
    controllers.forEach((ctrl, idx) => {
      if (idx !== keepIdx && !ctrl.signal.aborted) ctrl.abort();
    });
  };

  return new Promise<HedgedRunResult<T, R>>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      if (hedgeTimer) {
        clearTimeout(hedgeTimer);
        hedgeTimer = null;
      }
      opts.externalSignal?.removeEventListener('abort', onExternalAbort);
    };

    const startCandidate = (idx: number) => {
      if (settled || idx >= pair.length) return;
      if (idx === 1 && secondStarted) return;
      if (idx === 1) secondStarted = true;
      const candidate = pair[idx];
      const ctrl = controllers[idx];
      startedAt.set(idx, Date.now());

      opts
        .runCandidate(candidate, ctrl.signal, (chunk) => {
          if (settled || !chunk) return;
          if (winnerIdx === null) {
            winnerIdx = idx;
            winnerTtftMs = Date.now() - (startedAt.get(idx) ?? Date.now());
            if (hedgeTimer) { clearTimeout(hedgeTimer); hedgeTimer = null; }
            abortOthers(idx);
            for (const prev of buffered[idx]) opts.onDelta(prev, candidate);
            buffered[idx].length = 0;
            opts.onDelta(chunk, candidate);
          } else if (winnerIdx === idx) opts.onDelta(chunk, candidate);
          else buffered[idx].push(chunk);
        })
        .then((result) => {
          if (settled) return;
          if (winnerIdx !== null && winnerIdx !== idx) return;
          settled = true;
          cleanup();
          abortOthers(idx);
          const ttft = winnerTtftMs || Date.now() - (startedAt.get(idx) ?? Date.now());
          recordAttempt(candidate.provider, candidate.modelId, { ok: true, ttftMs: ttft });
          resolve({
            winner: candidate,
            result,
            ttftMs: ttft,
            hedged: secondStarted,
          });
        })
        .catch((err) => {
          if (settled) return;
          if (winnerIdx !== null && winnerIdx !== idx) return;
          const cat = classifyHealthErrorCategory(err);
          if (!opts.externalSignal?.aborted && !ctrl.signal.aborted) {
            recordAttempt(candidate.provider, candidate.modelId, { ok: false, errorCategory: cat });
          }
          lastError = err;
          failedCount += 1;

          // On immediate transient failure of candidate 0, launch candidate 1 without waiting for hedgeDelayMs
          if (idx === 0 && pair.length > 1 && !secondStarted && !opts.externalSignal?.aborted) {
            if (hedgeTimer) {
              clearTimeout(hedgeTimer);
              hedgeTimer = null;
            }
            startCandidate(1);
            return;
          }

          if (failedCount >= (secondStarted ? pair.length : 1)) {
            settled = true;
            cleanup();
            reject(lastError ?? new Error('All hedged candidates failed.'));
          }
        });
    };

    startCandidate(0);
    if (pair.length > 1) {
      hedgeTimer = setTimeout(() => {
        if (!settled && winnerIdx === null && !opts.externalSignal?.aborted) {
          startCandidate(1);
        }
      }, hedgeDelayMs);
      hedgeTimer.unref?.();
    }
  });
}
