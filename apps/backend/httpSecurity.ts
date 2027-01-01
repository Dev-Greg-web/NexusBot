import type { IncomingMessage, ServerResponse } from 'node:http';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';

export const MAX_BODY_BYTES = 8 * 1024 * 1024;
const ALLOWED_LOCAL_HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const OAUTH_CALLBACK_PATH = '/api/integrations/oauth/callback';

export class HttpBodyError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function isAllowedLocalRequest(
  req: IncomingMessage,
  pathname?: string,
): { ok: true } | { ok: false; error: string } {
  const host = Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host;
  if (host && !ALLOWED_LOCAL_HOST_RE.test(host.trim())) return { ok: false, error: 'Invalid Host header.' };
  const origin = Array.isArray(req.headers.origin) ? req.headers.origin[0] : req.headers.origin;
  const allowed = new Set(getRuntimeConfig().allowedOrigins);
  if (origin && !allowed.has(origin.trim().replace(/\/+$/, ''))) {
    return { ok: false, error: 'Cross-origin request blocked.' };
  }
  const fetchSite = Array.isArray(req.headers['sec-fetch-site']) ? req.headers['sec-fetch-site'][0] : req.headers['sec-fetch-site'];
  if (fetchSite && fetchSite.trim().toLowerCase() === 'cross-site') {
    const isOAuthCallback = (req.method ?? 'GET').toUpperCase() === 'GET' && pathname === OAUTH_CALLBACK_PATH;
    if (!isOAuthCallback) {
      return { ok: false, error: 'Cross-site request blocked.' };
    }
  }
  return { ok: true };
}

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(payload));
}

export async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new HttpBodyError('Request body too large', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) { resolve({}); return; }
      const ct = (Array.isArray(req.headers['content-type']) ? req.headers['content-type'][0] : req.headers['content-type']) ?? '';
      if (!ct.toLowerCase().includes('application/json')) {
        reject(new HttpBodyError('Content-Type must be application/json', 415));
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) resolve(parsed as Record<string, unknown>);
        else reject(new HttpBodyError('Expected JSON object', 400));
      } catch {
        reject(new HttpBodyError('Invalid JSON payload', 400));
      }
    });
    req.on('error', reject);
  });
}

export interface LoginRateLimiterOptions {
  maxAttempts?: number;
  windowMs?: number;
  lockMs?: number;
  maxEntries?: number;
}

interface LoginAttemptEntry {
  fails: number;
  firstFailAt: number;
  lockedUntil: number;
}

export function getClientIp(req: IncomingMessage): string {
  if (getRuntimeConfig().isCloud) {
    const cfIp = req.headers['cf-connecting-ip'];
    const cfVal = (Array.isArray(cfIp) ? cfIp[0] : cfIp)?.trim();
    if (cfVal) return cfVal;
    const fwd = req.headers['x-forwarded-for'];
    const raw = Array.isArray(fwd) ? fwd[0] : fwd;
    if (raw) {
      const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
      const last = parts[parts.length - 1];
      if (last) return last;
    }
  }
  return req.socket?.remoteAddress || 'unknown';
}

const EXPENSIVE_WORKFLOW_RUN_RE = /^\/api\/workflows\/[^/]+\/run\/?$/;

export function isExpensiveRoute(method: string, pathname: string): boolean {
  const m = method.toUpperCase();
  if (m !== 'POST' && m !== 'PUT' && m !== 'PATCH') return false;
  if (pathname === '/api/chat' || pathname === '/api/artifacts' || pathname.startsWith('/api/artifacts/')) return true;
  if (pathname.startsWith('/api/motion/')) return true;
  if (m === 'POST' && EXPENSIVE_WORKFLOW_RUN_RE.test(pathname)) return true;
  return false;
}

export interface ExpensiveLimiterOptions {
  maxPerWindow?: number;
  windowMs?: number;
  maxConcurrent?: number;
  maxEntries?: number;
}

export function createExpensiveRequestLimiter(opts: ExpensiveLimiterOptions = {}) {
  const maxPerWindow = opts.maxPerWindow ?? 30;
  const windowMs = opts.windowMs ?? 60_000;
  const maxConcurrent = opts.maxConcurrent ?? 4;
  const maxEntries = opts.maxEntries ?? 2_048;
  const buckets = new Map<string, { timestamps: number[]; active: number }>();

  const prune = (now: number) => {
    if (buckets.size < maxEntries) return;
    const cutoff = now - windowMs;
    for (const [k, b] of buckets) {
      b.timestamps = b.timestamps.filter((t) => t > cutoff);
      if (b.active <= 0 && b.timestamps.length === 0) buckets.delete(k);
    }
    if (buckets.size >= maxEntries) {
      const oldest = buckets.keys().next().value;
      if (oldest !== undefined) buckets.delete(oldest);
    }
  };

  return {
    acquire(ip: string, now = Date.now()): { allowed: true; release: () => void } | { allowed: false; retryAfterSec: number; reason: string } {
      prune(now);
      const cutoff = now - windowMs;
      let bucket = buckets.get(ip);
      if (!bucket) {
        bucket = { timestamps: [], active: 0 };
        buckets.set(ip, bucket);
      }
      bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
      if (bucket.active >= maxConcurrent) {
        return { allowed: false, retryAfterSec: 2, reason: 'Too many concurrent requests. Please wait.' };
      }
      if (bucket.timestamps.length >= maxPerWindow) {
        const oldest = bucket.timestamps[0] ?? now;
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)), reason: 'Rate limit exceeded for expensive endpoint.' };
      }
      bucket.timestamps.push(now);
      bucket.active += 1;
      let released = false;
      return {
        allowed: true,
        release: () => {
          if (released) return;
          released = true;
          bucket!.active = Math.max(0, bucket!.active - 1);
        },
      };
    },
  };
}

export function createLoginRateLimiter(opts: LoginRateLimiterOptions = {}) {
  const maxAttempts = opts.maxAttempts ?? 8;
  const windowMs = opts.windowMs ?? 15 * 60_000;
  const lockMs = opts.lockMs ?? 15 * 60_000;
  const maxEntries = opts.maxEntries ?? 4_096;
  const entries = new Map<string, LoginAttemptEntry>();

  const prune = (now: number) => {
    if (entries.size < maxEntries) return;
    for (const [ip, e] of entries) {
      if (e.lockedUntil <= now && now - e.firstFailAt > windowMs) entries.delete(ip);
    }
    if (entries.size >= maxEntries) {
      const oldest = entries.keys().next().value;
      if (oldest !== undefined) entries.delete(oldest);
    }
  };

  return {
    check(ip: string, now = Date.now()): { allowed: true } | { allowed: false; retryAfterSec: number } {
      const e = entries.get(ip);
      if (!e) return { allowed: true };
      if (e.lockedUntil > now) {
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((e.lockedUntil - now) / 1000)) };
      }
      if (now - e.firstFailAt > windowMs) {
        entries.delete(ip);
      }
      return { allowed: true };
    },
    recordFailure(ip: string, now = Date.now()): void {
      prune(now);
      const existing = entries.get(ip);
      if (!existing || now - existing.firstFailAt > windowMs) {
        entries.set(ip, { fails: 1, firstFailAt: now, lockedUntil: maxAttempts <= 1 ? now + lockMs : 0 });
        return;
      }
      existing.fails += 1;
      if (existing.fails >= maxAttempts) {
        existing.lockedUntil = now + lockMs;
      }
    },
    reset(ip: string): void {
      entries.delete(ip);
    },
  };
}
