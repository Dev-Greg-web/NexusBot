import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { fetchWithRetry } from '../../shared/providers/apiRetry.ts';

export const MAX_REDIRECTS = 5;
export const MAX_RESPONSE_BODY_BYTES = 5 * 1024 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const NATIVE_FETCH = globalThis.fetch;

export interface PinnedAddress { address: string; family: 4 | 6; }
export type DnsLookupFn = (hostname: string, opts: { all: true }) => Promise<Array<{ address: string; family: number }>>;
export interface PinnedHttpGetOptions { headers: Record<string, string>; timeoutMs: number; maxBodyBytes?: number; signal?: AbortSignal; }

const makeTimeoutError = (ms: number) => Object.assign(new Error(`Request timed out after ${ms}ms`), { name: 'TimeoutError', code: 'ETIMEDOUT' });
const makeAbortError = (signal?: AbortSignal) => {
  const r = signal?.reason;
  return Object.assign(new Error(r instanceof Error ? r.message : typeof r === 'string' ? r : 'Request aborted.'), { name: 'AbortError', code: 'ABORT_ERR' });
};
const makeBodyLimitError = (maxBytes: number) =>
  Object.assign(new Error(`Response body exceeded maximum allowed size of ${maxBytes} bytes.`), { name: 'ResponseSizeLimitError', code: 'ERR_BODY_TOO_LARGE' });

const toHeaders = (raw: http.IncomingHttpHeaders): Headers => {
  const h = new Headers();
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') h.set(k, v);
    else if (Array.isArray(v)) h.set(k, v.join(', '));
  }
  return h;
};

export function createPinnedLookup(pinned: PinnedAddress): net.LookupFunction {
  return (_host, opts, cb) => {
    if (typeof opts === 'function') {
      (opts as (err: null, address: string, family: number) => void)(null, pinned.address, pinned.family);
      return;
    }
    if (opts && typeof opts === 'object' && opts.all) cb(null, [{ address: pinned.address, family: pinned.family }]);
    else cb(null, pinned.address, pinned.family);
  };
}

function expandIpv6(ip: string): number[] | null {
  const clean = ip.split('%')[0].toLowerCase();
  if (clean.includes('.')) {
    const lastColon = clean.lastIndexOf(':');
    if (lastColon === -1) return null;
    const o = clean.slice(lastColon + 1).split('.').map(Number);
    if (o.length !== 4 || o.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    return expandIpv6(`${clean.slice(0, lastColon)}:${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`);
  }
  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const parse = (p: string) => (p ? p.split(':').map((g) => parseInt(g, 16)) : []);
  const left = parse(halves[0]), right = halves.length === 2 ? parse(halves[1]) : [];
  if ([...left, ...right].some((n) => Number.isNaN(n) || n < 0 || n > 0xffff)) return null;
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  return [...left, ...new Array<number>(Math.max(0, missing)).fill(0), ...right];
}

const isPrivateIpv4Octets = (a: number, b: number, c: number): boolean =>
  a === 0 || a === 10 || a === 127 || a >= 224 ||
  (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
  (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) ||
  (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19)) ||
  (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);

export function isPrivateOrReservedIp(ip: string): boolean {
  const bare = ip.trim().replace(/^\[|\]$/g, '').split('%')[0];
  const family = net.isIP(bare);
  if (family === 4) {
    const p = bare.split('.').map(Number);
    return p.length !== 4 || p.some((n) => Number.isNaN(n)) || isPrivateIpv4Octets(p[0], p[1], p[2]);
  }
  if (family === 6) {
    const g = expandIpv6(bare);
    if (!g || g.length !== 8) return true;
    const zero6 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;
    if (zero6) return true; // ::, ::1, and IPv4-compatible ::/96
    if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
      return isPrivateIpv4Octets((g[6] >> 8) & 0xff, g[6] & 0xff, (g[7] >> 8) & 0xff);
    }
    if (g[0] === 0x0064 && g[1] === 0xff9b && (g[2] === 0 || g[2] === 1)) return true; // NAT64
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // Discard
    if (g[0] === 0x2002) return isPrivateIpv4Octets((g[1] >> 8) & 0xff, g[1] & 0xff, (g[2] >> 8) & 0xff); // 6to4
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // Documentation
    return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xff00) === 0xff00;
  }
  return true;
}

function isNonCanonicalIpv4Host(bare: string): boolean {
  if (!/^[0-9a-fx.]+$/i.test(bare)) return false;
  const parts = bare.split('.');
  if (parts.length > 4) return false;
  if (parts.length === 1 && (/^0x[0-9a-f]+$/i.test(parts[0]) || /^\d+$/.test(parts[0]))) return true;
  if (parts.some((p) => /^0x[0-9a-f]+$/i.test(p) || (p.length > 1 && /^0[0-7]+$/.test(p)))) return true;
  return parts.length < 4 && parts.every((p) => /^\d+$/.test(p));
}

async function resolveWithDeadline(lookupFn: DnsLookupFn, host: string, signal?: AbortSignal, deadlineAt?: number) {
  if (signal?.aborted) throw makeAbortError(signal);
  const remaining = deadlineAt !== undefined ? deadlineAt - Date.now() : undefined;
  if (remaining !== undefined && remaining <= 0) throw makeTimeoutError(0);
  const lookupPromise = lookupFn(host, { all: true });
  if (!signal && remaining === undefined) return lookupPromise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const racers: Array<Promise<never>> = [];
  if (remaining !== undefined) {
    racers.push(new Promise<never>((_, rej) => { timer = setTimeout(() => rej(makeTimeoutError(remaining)), Math.max(1, remaining)); }));
  }
  if (signal) {
    racers.push(new Promise<never>((_, rej) => { onAbort = () => rej(makeAbortError(signal)); signal.addEventListener('abort', onAbort, { once: true }); }));
  }
  try {
    return await Promise.race([lookupPromise, ...racers]);
  } catch (err) {
    lookupPromise.catch(() => undefined);
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  }
}

export async function assertPublicHttpUrl(
  rawUrl: string,
  opts?: { skipDns?: boolean; dnsLookup?: DnsLookupFn; signal?: AbortSignal; deadlineAt?: number },
): Promise<{ url: URL; pinnedAddress?: PinnedAddress }> {
  let parsed: URL;
  try { parsed = new URL(rawUrl.trim()); } catch { throw new Error(`Invalid URL: "${rawUrl}".`); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Blocked URL scheme "${parsed.protocol}". Only http:// and https:// are allowed.`);
  }
  if (parsed.username || parsed.password) throw new Error('Blocked URL containing embedded credentials.');
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error(`SSRF blocked: local/internal host "${host}" is not allowed.`);
  }
  const bare = host.replace(/^\[|\]$/g, '');
  if (bare.includes('%')) throw new Error(`SSRF blocked: IPv6 zone identifier in "${bare}" is not allowed.`);
  const literalFamily = net.isIP(bare);
  if (literalFamily !== 0) {
    if (isPrivateOrReservedIp(bare)) throw new Error(`SSRF blocked: private/reserved IP "${bare}" is not allowed.`);
    return { url: parsed, pinnedAddress: { address: bare, family: literalFamily as 4 | 6 } };
  }
  if (isNonCanonicalIpv4Host(bare)) throw new Error(`SSRF blocked: non-canonical numeric IP host "${bare}" is not allowed.`);
  if (opts?.skipDns) return { url: parsed };
  const lookupFn = opts?.dnsLookup ?? ((h: string, o: { all: true }) => dns.lookup(h, o));
  const records = await resolveWithDeadline(lookupFn, bare, opts?.signal, opts?.deadlineAt);
  if (!records.length) throw new Error(`DNS lookup returned no addresses for "${bare}".`);
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error(`SSRF blocked: "${bare}" resolves to private/reserved IP "${rec.address}".`);
    }
  }
  return { url: parsed, pinnedAddress: { address: records[0].address, family: records[0].family === 6 ? 6 : 4 } };
}

export function pinnedHttpGet(target: URL, pinned: PinnedAddress, opts: PinnedHttpGetOptions): Promise<Response> {
  if (opts.signal?.aborted) return Promise.reject(makeAbortError(opts.signal));
  const maxBodyBytes = opts.maxBodyBytes ?? MAX_RESPONSE_BODY_BYTES;
  const timeoutMs = Math.max(1, opts.timeoutMs);
  const isHttps = target.protocol === 'https:';
  const bareHost = target.hostname.replace(/^\[|\]$/g, '');
  const lib = isHttps ? https : http;

  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    let activeRes: http.IncomingMessage | null = null;
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    const cleanup = () => {
      clearTimeout(timer);
      if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
    };
    const finish = (response: Response) => {
      if (settled) return false;
      settled = true;
      cleanup();
      Object.defineProperty(response, 'url', { value: target.href });
      resolve(response);
      return true;
    };
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      cleanup();
      activeRes?.destroy();
      req.destroy();
      reject(err);
    };
    const onAbort = () => fail(makeAbortError(opts.signal));
    const timer = setTimeout(() => fail(makeTimeoutError(timeoutMs)), timeoutMs);
    if (opts.signal) opts.signal.addEventListener('abort', onAbort, { once: true });

    const req = lib.request(
      {
        protocol: target.protocol, hostname: bareHost,
        port: target.port ? Number(target.port) : (isHttps ? 443 : 80),
        path: `${target.pathname}${target.search}`, method: 'GET',
        headers: { ...opts.headers, Host: target.host },
        servername: isHttps && net.isIP(bareHost) === 0 ? bareHost : undefined,
        lookup: createPinnedLookup(pinned),
      },
      (res) => {
        activeRes = res;
        const resHeaders = toHeaders(res.headers);
        const status = res.statusCode ?? 500;
        if (status === 204 || status === 304 || (status >= 300 && status < 400)) {
          if (finish(new Response(null, { status, statusText: res.statusMessage ?? '', headers: resHeaders }))) res.destroy();
          return;
        }
        const rawLength = resHeaders.get('content-length');
        const contentLength = rawLength !== null ? Number(rawLength) : NaN;
        if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) return fail(makeBodyLimitError(maxBodyBytes));
        res.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > maxBodyBytes) fail(makeBodyLimitError(maxBodyBytes));
          else chunks.push(chunk);
        });
        res.on('end', () => {
          const body = Buffer.concat(chunks, totalBytes);
          chunks.length = 0;
          finish(new Response(body, { status, statusText: res.statusMessage ?? '', headers: resHeaders }));
        });
        res.on('close', () => { if (!settled && !res.complete) fail(new Error('HTTP response terminated before completion.')); });
        res.on('error', fail);
      },
    );
    req.on('error', fail);
    req.end();
  });
}

export async function fetchPublicPageResponse(
  rawUrl: string,
  opts: {
    headers?: Record<string, string>; timeoutMs?: number; followRedirects?: boolean;
    fetcher?: typeof fetch; module?: string; signal?: AbortSignal;
    maxBodyBytes?: number; dnsLookup?: DnsLookupFn; pinnedGet?: typeof pinnedHttpGet;
  } = {},
): Promise<{ response: Response; finalUrl: string; redirectCount: number; redirectStopped?: string }> {
  const timeoutMs = Math.min(20_000, Math.max(1000, opts.timeoutMs ?? 10_000));
  const deadlineAt = Date.now() + timeoutMs;
  const follow = opts.followRedirects !== false;
  const fetcher = opts.fetcher ?? fetch;
  const usePinned = fetcher === NATIVE_FETCH;
  const headers = opts.headers ?? { 'User-Agent': 'Mozilla/5.0 (compatible; NEXUS browser_open_url/1.0)' };
  const checkOpts = { skipDns: !usePinned, dnsLookup: opts.dnsLookup, signal: opts.signal, deadlineAt };
  let currentCheck = await assertPublicHttpUrl(rawUrl, checkOpts);
  let current = currentCheck.url;
  let redirectCount = 0;

  while (true) {
    if (opts.signal?.aborted) throw makeAbortError(opts.signal);
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) throw makeTimeoutError(timeoutMs);
    const res = usePinned && currentCheck.pinnedAddress
      ? await (opts.pinnedGet ?? pinnedHttpGet)(current, currentCheck.pinnedAddress, {
          headers, timeoutMs: remainingMs, maxBodyBytes: opts.maxBodyBytes, signal: opts.signal,
        })
      : await fetchWithRetry(
          current.href, { headers, redirect: 'manual' },
          { idempotent: true, maxRetries: 1, timeoutMs: remainingMs, defaultBackoffMs: 300, module: opts.module ?? 'browser-service', provider: 'http', fetcher },
        );
    if (REDIRECT_STATUSES.has(res.status)) {
      const location = res.headers.get('location');
      if (!follow || !location) {
        return { response: res, finalUrl: current.href, redirectCount, redirectStopped: `HTTP ${res.status} redirect${location ? ` to ${location}` : ''} not followed.` };
      }
      if (redirectCount >= MAX_REDIRECTS) {
        return { response: res, finalUrl: current.href, redirectCount, redirectStopped: `Too many redirects (max ${MAX_REDIRECTS}).` };
      }
      currentCheck = await assertPublicHttpUrl(new URL(location, current).href, checkOpts);
      current = currentCheck.url;
      redirectCount++;
      continue;
    }
    return { response: res, finalUrl: current.href, redirectCount };
  }
}

export { fetchPublicHttp, type FetchPublicHttpOptions, type FetchPublicHttpResult } from './ssrfFetch.ts';
