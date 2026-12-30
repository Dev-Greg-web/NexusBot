import type { ProviderFailureKind } from './completion.ts';

export class ProviderCallError extends Error {
  status?: number;
  retryable: boolean;
  cooldownReason?: string;
  failureKind?: ProviderFailureKind;

  constructor(
    message: string,
    retryable: boolean,
    status?: number,
    cooldownReason?: string,
    failureKind?: ProviderFailureKind,
  ) {
    super(message);
    this.name = 'ProviderCallError';
    this.retryable = retryable;
    this.status = status;
    this.cooldownReason = cooldownReason;
    this.failureKind = failureKind;
  }
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504 || status === 529;
}

export async function readApiErrorMessage(res: Response): Promise<string | null> {
  try {
    const text = await res.text();
    if (!text) return null;
    try {
      const json = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      if (typeof json.error === 'string' && json.error.trim()) return json.error.trim();
      if (json.error && typeof json.error === 'object' && typeof json.error.message === 'string' && json.error.message.trim()) {
        return json.error.message.trim();
      }
      if (typeof json.message === 'string' && json.message.trim()) return json.message.trim();
    } catch {
      return text.slice(0, 300).trim() || null;
    }
    return null;
  } catch {
    return null;
  }
}

export function classifyHttpError(provider: string, status: number, detail?: string | null): ProviderCallError {
  const suffix = detail ? `: ${detail}` : '.';
  if (status === 401 || status === 403) {
    return new ProviderCallError(`${provider} authentication error (${status})${suffix}`, false, status, undefined, 'provider_error');
  }
  if (status === 402) {
    return new ProviderCallError(`${provider} insufficient credits (${status})${suffix}`, false, status, undefined, 'provider_error');
  }
  if (status === 400 || status === 404 || status === 422) {
    return new ProviderCallError(`${provider} invalid request or model (${status})${suffix}`, false, status, undefined, 'provider_error');
  }
  if (status === 413 || /request too large|tokens per minute|payload too large/i.test(detail ?? '')) {
    return new ProviderCallError(`${provider} payload/TPM limit (${status})${suffix}`, true, status, 'Payload too large (413)', 'http_429');
  }
  if (status === 429) {
    return new ProviderCallError(`${provider} rate limit (429)${suffix}`, true, status, undefined, 'http_429');
  }
  if (status === 503) {
    return new ProviderCallError(`${provider} temporarily unavailable (${status})${suffix}`, true, status, undefined, 'http_503');
  }
  if (status === 504) {
    return new ProviderCallError(`${provider} gateway timeout (${status})${suffix}`, true, status, undefined, 'timeout');
  }
  if (isRetryableHttpStatus(status)) {
    return new ProviderCallError(`${provider} temporarily unavailable (${status})${suffix}`, true, status, undefined, 'transport_error');
  }
  return new ProviderCallError(`${provider} HTTP error (${status})${suffix}`, false, status, undefined, 'provider_error');
}

export async function readSseLines(
  body: ReadableStream<Uint8Array>,
  onData: (data: string) => void,
  onComment?: (comment: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  const emitLine = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.startsWith(':')) {
      onComment?.(trimmed.slice(1).trim());
    } else if (trimmed.startsWith('data:')) {
      onData(trimmed.slice(5).trim());
    }
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) emitLine(line);
  }
  if (buffer.trim()) {
    for (const line of buffer.split('\n')) emitLine(line);
  }
}
