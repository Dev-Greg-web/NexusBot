export type NetworkErrorCategory =
  | 'transient'
  | 'timeout'
  | 'rate_limit'
  | 'invalid_model'
  | 'cancelled'
  | 'permanent'
  | 'auth'
  | 'config'
  | 'provider'
  | 'transport';

export interface FetchRetryOptions {
  maxRetries?: number;
  defaultBackoffMs?: number;
  maxBackoffMs?: number;
  timeoutMs?: number;
  deadlineMs?: number;
  idempotent?: boolean;
  module?: string;
  provider?: string;
  fetcher?: typeof fetch;
  jitterFn?: () => number;
}

export class HttpReliabilityError extends Error {
  category: NetworkErrorCategory;
  retryable: boolean;
  status?: number;
  code?: string;
  attempts: number;
  durationMs: number;

  constructor(
    message: string,
    opts: {
      category: NetworkErrorCategory;
      retryable: boolean;
      status?: number;
      code?: string;
      attempts?: number;
      durationMs?: number;
      cause?: unknown;
    },
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = 'HttpReliabilityError';
    this.category = opts.category;
    this.retryable = opts.retryable;
    this.status = opts.status;
    this.code = opts.code;
    this.attempts = opts.attempts ?? 1;
    this.durationMs = opts.durationMs ?? 0;
  }
}

const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504, 529]);
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const TRANSPORT_CODE_RE = /\b(?:ECONNRESET|ECONNREFUSED|EPIPE|ENOTFOUND|EAI_AGAIN|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT)\b/i;

function extractErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const direct = (err as { code?: unknown }).code;
  if (typeof direct === 'string' && direct) return direct;
  const cause = (err as { cause?: unknown }).cause;
  if (cause && typeof cause === 'object') {
    const nested = (cause as { code?: unknown }).code;
    if (typeof nested === 'string' && nested) return nested;
  }
  return undefined;
}

export function classifyNetworkError(
  err: unknown,
  status?: number,
): { category: NetworkErrorCategory; retryable: boolean; code?: string } {
  if (status === 401 || status === 403) return { category: 'auth', retryable: false };
  if (status === 404) return { category: 'invalid_model', retryable: false };
  if (status === 429) return { category: 'rate_limit', retryable: true };
  if (status === 504) return { category: 'timeout', retryable: true };
  if (status === 400 || status === 402 || status === 422) return { category: 'permanent', retryable: false };
  if (status !== undefined && RETRYABLE_HTTP_STATUSES.has(status)) return { category: 'transient', retryable: true };
  if (status !== undefined && status >= 400) return { category: 'provider', retryable: false };

  const code = extractErrorCode(err);
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');

  if (err instanceof HttpReliabilityError) return { category: err.category, retryable: err.retryable, code: err.code };
  if (name === 'TimeoutError' || code === 'ETIMEDOUT' || /timed out|timeout|deadline exceeded/i.test(msg)) {
    return { category: 'timeout', retryable: true, code: code ?? 'ETIMEDOUT' };
  }
  if (name === 'AbortError') return { category: 'cancelled', retryable: false, code };
  if ((code && TRANSPORT_CODE_RE.test(code)) || /ECONNRESET|ECONNREFUSED|EPIPE|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up|network error/i.test(msg)) {
    return { category: 'transport', retryable: true, code };
  }
  if (/invalid url|err_invalid_url|missing api key|not configured/i.test(msg) || code === 'ERR_INVALID_URL') {
    return { category: 'config', retryable: false, code };
  }
  return { category: 'provider', retryable: false, code };
}

export function parseRetryAfterMs(header: string | null, fallbackMs: number, maxMs = 4000): number {
  if (!header) return fallbackMs;
  const trimmed = header.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(maxMs, Math.max(50, Math.round(seconds * 1000)));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return Math.min(maxMs, Math.max(50, delta));
  }
  return fallbackMs;
}

export function computeBackoffMs(
  attempt: number,
  baseMs = 500,
  maxMs = 4000,
  jitterFn: () => number = Math.random,
): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt)));
  const jitter = Math.round(Math.min(exp * 0.3, 300) * Math.max(0, Math.min(1, jitterFn())));
  return Math.min(maxMs, Math.round(exp + jitter));
}

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('Aborted during retry backoff'), { name: 'AbortError' }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createAttemptSignal(
  external: AbortSignal | null | undefined,
  timeoutMs: number | undefined,
  deadlineAt: number | undefined,
): AbortSignal | undefined {
  const parts: AbortSignal[] = [];
  if (external) parts.push(external);
  const remainingDeadline = deadlineAt !== undefined ? Math.max(1, deadlineAt - Date.now()) : undefined;
  const effectiveTimeout = timeoutMs !== undefined && remainingDeadline !== undefined
    ? Math.min(timeoutMs, remainingDeadline)
    : timeoutMs ?? remainingDeadline;
  if (effectiveTimeout !== undefined && effectiveTimeout > 0) parts.push(AbortSignal.timeout(effectiveTimeout));
  if (parts.length === 0) return undefined;
  return parts.length === 1 ? parts[0] : AbortSignal.any(parts);
}

function logHttpOutcome(info: {
  module: string;
  provider: string;
  startedAt: string;
  durationMs: number;
  attempts: number;
  errorCategory: NetworkErrorCategory | 'none';
  status?: number;
}): void {
  if (info.attempts > 1 || info.errorCategory !== 'none') {
    console.warn('[http-reliability]', info);
  }
}

export async function safeParseJsonResponse<T>(
  res: Response,
  ctx: { module: string; provider: string },
): Promise<T> {
  const started = Date.now();
  if (typeof res.text !== 'function') {
    if (typeof res.json === 'function') return (await res.json()) as T;
    throw new HttpReliabilityError(
      `${ctx.provider} returned an unreadable response body.`,
      { category: 'provider', retryable: false, status: res.status, durationMs: Date.now() - started },
    );
  }
  const raw = await res.text();
  if (!raw || !raw.trim()) {
    throw new HttpReliabilityError(
      `${ctx.provider} returned an empty response body.`,
      { category: 'provider', retryable: false, status: res.status, durationMs: Date.now() - started },
    );
  }
  try {
    return JSON.parse(raw) as T;
  } catch (cause) {
    throw new HttpReliabilityError(
      `${ctx.provider} returned invalid JSON.`,
      { category: 'provider', retryable: false, status: res.status, durationMs: Date.now() - started, cause },
    );
  }
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  options?: FetchRetryOptions,
): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const idempotent = options?.idempotent ?? IDEMPOTENT_METHODS.has(method);
  const effectiveMaxRetries = idempotent ? Math.max(0, options?.maxRetries ?? 1) : 0;
  const baseBackoffMs = options?.defaultBackoffMs ?? 600;
  const maxBackoffMs = options?.maxBackoffMs ?? 4000;
  const moduleName = options?.module ?? 'http';
  const provider = options?.provider ?? 'unknown';
  const fetcher = options?.fetcher ?? fetch;
  const jitterFn = options?.jitterFn ?? Math.random;
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const deadlineAt = options?.deadlineMs !== undefined ? startedMs + options.deadlineMs : undefined;

  let attempt = 0;
  while (true) {
    if (init.signal?.aborted) {
      logHttpOutcome({ module: moduleName, provider, startedAt, durationMs: Date.now() - startedMs, attempts: attempt, errorCategory: 'cancelled' });
      throw Object.assign(new Error('Request cancelled by AbortSignal.'), { name: 'AbortError' });
    }
    if (deadlineAt !== undefined && Date.now() >= deadlineAt) {
      logHttpOutcome({ module: moduleName, provider, startedAt, durationMs: Date.now() - startedMs, attempts: attempt, errorCategory: 'timeout' });
      throw new HttpReliabilityError(`${provider} request deadline exceeded (${options?.deadlineMs}ms).`, {
        category: 'timeout', retryable: false, code: 'ETIMEDOUT', attempts: attempt, durationMs: Date.now() - startedMs,
      });
    }

    const attemptSignal = createAttemptSignal(init.signal, options?.timeoutMs, deadlineAt);
    try {
      const res = await fetcher(url, { ...init, signal: attemptSignal });
      const retryableStatus = RETRYABLE_HTTP_STATUSES.has(res.status);
      if (!retryableStatus || attempt >= effectiveMaxRetries || init.signal?.aborted) {
        const cls = res.ok ? null : classifyNetworkError(null, res.status);
        logHttpOutcome({
          module: moduleName, provider, startedAt, durationMs: Date.now() - startedMs,
          attempts: attempt + 1, errorCategory: cls ? cls.category : 'none', status: res.status,
        });
        return res;
      }
      const fallback = computeBackoffMs(attempt, baseBackoffMs, maxBackoffMs, jitterFn);
      const waitMs = res.status === 429 ? parseRetryAfterMs(res.headers?.get?.('retry-after') ?? null, fallback, maxBackoffMs) : fallback;
      attempt += 1;
      if (deadlineAt !== undefined && Date.now() + waitMs >= deadlineAt) {
        return res;
      }
      await sleep(waitMs, init.signal);
    } catch (err) {
      const cls = classifyNetworkError(err);
      const canRetry = cls.retryable && attempt < effectiveMaxRetries && !init.signal?.aborted;
      if (!canRetry) {
        logHttpOutcome({
          module: moduleName, provider, startedAt, durationMs: Date.now() - startedMs,
          attempts: attempt + 1, errorCategory: cls.category,
        });
        throw err;
      }
      const waitMs = computeBackoffMs(attempt, baseBackoffMs, maxBackoffMs, jitterFn);
      attempt += 1;
      if (deadlineAt !== undefined && Date.now() + waitMs >= deadlineAt) {
        throw err;
      }
      await sleep(waitMs, init.signal);
    }
  }
}
