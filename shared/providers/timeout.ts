export const TTFT_TIMEOUT_MS = 60_000;
export const STREAM_TIMEOUT_MS = 120_000;
export const TRANSIENT_COOLDOWN_SECONDS = 45;

export interface StreamTimeoutController {
  signal: AbortSignal;
  markFirstToken: () => void;
  markActivity: () => void;
  didTtftTimeout: () => boolean;
  didTotalTimeout: () => boolean;
  wasExternallyAborted: () => boolean;
  cleanup: () => void;
}

/**
 * Separates Time-To-First-Token (TTFT, 60s) from total stream timeout (120s).
 * Aborts early if no text delta arrives within `ttftTimeoutMs`.
 */
export function createStreamTimeoutController(
  totalTimeoutMs: number,
  ttftTimeoutMs: number = TTFT_TIMEOUT_MS,
  externalSignal?: AbortSignal,
): StreamTimeoutController {
  const controller = new AbortController();
  const timeoutReason = () => new DOMException('Provider stream timeout.', 'TimeoutError');
  let gotFirstToken = false;
  let ttftExpired = false;
  let totalExpired = false;
  let externalAborted = false;

  const totalTimer = setTimeout(() => {
    if (controller.signal.aborted) return;
    totalExpired = true;
    controller.abort(timeoutReason());
  }, totalTimeoutMs);
  let ttftTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    if (controller.signal.aborted) return;
    if (!gotFirstToken) {
      ttftExpired = true;
      controller.abort(timeoutReason());
    }
  }, ttftTimeoutMs);

  const onExternalAbort = () => {
    if (controller.signal.aborted) return;
    externalAborted = true;
    controller.abort(externalSignal?.reason ?? new DOMException('Request cancelled.', 'AbortError'));
  };
  if (externalSignal?.aborted) {
    externalAborted = true;
    controller.abort();
  } else externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  return {
    signal: controller.signal,
    markFirstToken() {
      if (gotFirstToken) return;
      gotFirstToken = true;
      if (ttftTimer) {
        clearTimeout(ttftTimer);
        ttftTimer = null;
      }
    },
    markActivity() {
      if (gotFirstToken || controller.signal.aborted) return;
      if (ttftTimer) clearTimeout(ttftTimer);
      ttftTimer = setTimeout(() => {
        if (controller.signal.aborted || gotFirstToken) return;
        ttftExpired = true;
        controller.abort(timeoutReason());
      }, ttftTimeoutMs);
    },
    didTtftTimeout: () => ttftExpired,
    didTotalTimeout: () => totalExpired,
    wasExternallyAborted: () => externalAborted,
    cleanup() {
      clearTimeout(totalTimer);
      if (ttftTimer) {
        clearTimeout(ttftTimer);
        ttftTimer = null;
      }
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}
