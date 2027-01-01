import http from 'node:http';
import https from 'node:https';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import {
  assertPublicHttpUrl,
  createPinnedLookup,
  MAX_REDIRECTS,
  MAX_RESPONSE_BODY_BYTES,
  type PinnedAddress,
} from './ssrfGuard.ts';

export interface FetchPublicHttpOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs?: number;
  maxRedirects?: number;
  maxBodyBytes?: number;
  /** Allows loopback (127.0.0.1/localhost/::1) ONLY in local runtime mode. Forced false in cloud. */
  allowLoopbackInLocal?: boolean;
  signal?: AbortSignal;
}

export interface FetchPublicHttpResult {
  ok: boolean;
  status: number;
  statusText: string;
  url: string;
  headers: Record<string, string>;
  body: Buffer;
  text: () => string;
  json: <T = unknown>() => T;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function isLoopbackUrl(parsed: URL): boolean {
  return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
}

function normalizeHeaders(raw: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
  }
  return out;
}

function sendPinnedRequest(opts: {
  url: URL;
  pinned?: PinnedAddress;
  method: string;
  headers: Record<string, string>;
  body?: string | Buffer;
  timeoutMs: number;
  maxBodyBytes: number;
  signal?: AbortSignal;
}): Promise<{ status: number; statusText: string; headers: Record<string, string>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const isHttps = opts.url.protocol === 'https:';
    const transport = isHttps ? https : http;
    const reqHeaders: Record<string, string> = { ...opts.headers };
    if (opts.body !== undefined && reqHeaders['content-length'] === undefined && reqHeaders['Content-Length'] === undefined) {
      reqHeaders['content-length'] = String(Buffer.byteLength(opts.body));
    }
    const req = transport.request(
      {
        protocol: opts.url.protocol,
        hostname: opts.url.hostname,
        port: opts.url.port || (isHttps ? 443 : 80),
        path: `${opts.url.pathname}${opts.url.search}`,
        method: opts.method,
        headers: reqHeaders,
        ...(opts.pinned ? { lookup: createPinnedLookup(opts.pinned) } : {}),
        timeout: opts.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > opts.maxBodyBytes) {
            req.destroy(new Error(`Response body exceeded limit of ${opts.maxBodyBytes} bytes.`));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            statusText: res.statusMessage ?? '',
            headers: normalizeHeaders(res.headers),
            body: Buffer.concat(chunks),
          });
        });
        res.on('error', reject);
      },
    );

    const onAbort = () => req.destroy(new Error('Request aborted.'));
    if (opts.signal) {
      if (opts.signal.aborted) {
        onAbort();
        return;
      }
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }
    req.on('timeout', () => req.destroy(new Error(`Request timed out after ${opts.timeoutMs}ms.`)));
    req.on('error', (err) => {
      opts.signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    req.on('close', () => {
      opts.signal?.removeEventListener('abort', onAbort);
    });

    if (opts.body !== undefined && opts.method !== 'GET' && opts.method !== 'HEAD') {
      req.write(opts.body);
    }
    req.end();
  });
}

/**
 * SSRF-safe HTTP client with DNS pinning, manual redirect re-validation,
 * cross-origin credential stripping, timeout, and response byte limit.
 */
export async function fetchPublicHttp(
  rawUrl: string,
  opts: FetchPublicHttpOptions = {},
): Promise<FetchPublicHttpResult> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxRedirects = opts.maxRedirects ?? MAX_REDIRECTS;
  const maxBodyBytes = opts.maxBodyBytes ?? MAX_RESPONSE_BODY_BYTES;
  const allowLoopback = !getRuntimeConfig().isCloud && Boolean(opts.allowLoopbackInLocal);
  let method = (opts.method ?? 'GET').toUpperCase();
  let currentUrl = rawUrl;
  let headers: Record<string, string> = { ...(opts.headers ?? {}) };
  let body = opts.body;
  let initialOrigin = '';

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Blocked non-HTTP(S) URL protocol: ${parsed.protocol}`);
    }
    if (parsed.username || parsed.password) {
      throw new Error('Blocked URL containing embedded credentials.');
    }

    let pinned: PinnedAddress | undefined;
    if (!(allowLoopback && isLoopbackUrl(parsed))) {
      const validated = await assertPublicHttpUrl(currentUrl);
      pinned = validated.pinnedAddress;
    }

    if (hop === 0) {
      initialOrigin = parsed.origin;
    } else if (parsed.origin !== initialOrigin) {
      for (const k of Object.keys(headers)) {
        const lower = k.toLowerCase();
        if (lower === 'authorization' || lower === 'cookie' || lower === 'proxy-authorization') {
          delete headers[k];
        }
      }
    }

    const res = await sendPinnedRequest({
      url: parsed,
      pinned,
      method,
      headers,
      body,
      timeoutMs,
      maxBodyBytes,
      signal: opts.signal,
    });

    const isRedirect = res.status >= 300 && res.status < 400 && Boolean(res.headers.location);
    if (!isRedirect) {
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        statusText: res.statusText,
        url: parsed.toString(),
        headers: res.headers,
        body: res.body,
        text: () => res.body.toString('utf8'),
        json: <T = unknown>() => JSON.parse(res.body.toString('utf8')) as T,
      };
    }

    if (hop === maxRedirects) {
      throw new Error(`Exceeded maximum redirect limit (${maxRedirects}).`);
    }
    currentUrl = new URL(res.headers.location, parsed).toString();
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method !== 'GET' && method !== 'HEAD')) {
      method = 'GET';
      body = undefined;
    }
  }

  throw new Error('Unexpected redirect termination.');
}
