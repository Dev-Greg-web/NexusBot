import { killSwitch } from '../../shared/security/killSwitch.ts';
import type { ChatMessage, StreamParams } from '../../shared/providers/streamers.ts';
import { routeChatStream, type ModelRef, type RouterEvent, type RouteRequest } from '../router/router.ts';

export const MAX_ARENA_MODELS = 3;

export interface ArenaSlotResult {
  model: ModelRef;
  ok: boolean;
  output: string;
  error?: string;
  ttftMs: number | null;
  totalMs: number;
  charCount: number;
}

export interface ArenaComparisonResult {
  ok: boolean;
  blockedByKillSwitch?: boolean;
  error?: string;
  fastestTtftIndex: number | null;
  results: ArenaSlotResult[];
}

export type ArenaRouteFn = (
  req: RouteRequest,
  onEvent: (event: RouterEvent) => void,
  signal?: AbortSignal,
) => Promise<void>;

export interface RunArenaOptions {
  prompt: string;
  models: ModelRef[];
  systemPrompt?: string;
  params?: Partial<StreamParams>;
  signal?: AbortSignal;
  routeFn?: ArenaRouteFn;
}

export async function runModelArenaComparison(opts: RunArenaOptions): Promise<ArenaComparisonResult> {
  if (killSwitch.isStopped()) {
    return {
      ok: false,
      blockedByKillSwitch: true,
      error: 'Emergency Stop jest aktywny — Arena jest zablokowana.',
      fastestTtftIndex: null,
      results: [],
    };
  }

  const trimmedPrompt = opts.prompt.trim();
  if (!trimmedPrompt) {
    return { ok: false, error: 'Prompt nie może być pusty.', fastestTtftIndex: null, results: [] };
  }

  if (opts.models.length === 0) {
    return { ok: false, error: 'Wybierz co najmniej jeden model.', fastestTtftIndex: null, results: [] };
  }

  if (opts.models.length > MAX_ARENA_MODELS) {
    return {
      ok: false,
      error: `Arena obsługuje maksymalnie ${MAX_ARENA_MODELS} modele równolegle.`,
      fastestTtftIndex: null,
      results: [],
    };
  }

  const routeFn = opts.routeFn ?? routeChatStream;
  const messages: ChatMessage[] = [
    ...(opts.systemPrompt?.trim() ? [{ role: 'system' as const, content: opts.systemPrompt.trim() }] : []),
    { role: 'user', content: trimmedPrompt },
  ];
  const params: StreamParams = {
    temperature: opts.params?.temperature ?? 0.7,
    maxTokens: opts.params?.maxTokens ?? 1024,
  };

  const results = await Promise.all(
    opts.models.map(async (model, idx): Promise<ArenaSlotResult> => {
      const startedAt = Date.now();
      let ttftMs: number | null = null;
      let output = '';
      let error: string | undefined;

      try {
        await routeFn(
          {
            botId: `arena-${idx}`,
            botName: `Arena (${model.modelId})`,
            mode: 'manual',
            primary: model,
            fallbacks: [],
            freePoolIds: [],
            useOpenRouterFreeAuto: false,
            params,
            messages,
          },
          (event) => {
            if (event.type === 'delta' && event.text) {
              if (ttftMs === null) ttftMs = Date.now() - startedAt;
              output = event.replace ? event.text : output + event.text;
            } else if (event.type === 'error') {
              error = event.message;
            }
          },
          opts.signal,
        );
      } catch (err) {
        error = err instanceof Error ? err.message : 'Błąd strumieniowania modelu.';
      }

      const totalMs = Date.now() - startedAt;
      return {
        model,
        ok: !error,
        output,
        error,
        ttftMs,
        totalMs,
        charCount: output.length,
      };
    }),
  );

  let fastestTtftIndex: number | null = null;
  let bestTtft = Number.POSITIVE_INFINITY;
  results.forEach((r, idx) => {
    if (r.ok && r.ttftMs !== null && r.ttftMs < bestTtft) {
      bestTtft = r.ttftMs;
      fastestTtftIndex = idx;
    }
  });

  return {
    ok: results.some((r) => r.ok),
    fastestTtftIndex,
    results,
  };
}
