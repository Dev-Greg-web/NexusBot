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
    const fwd = req.headers['x-forwarded-for'];
    const raw = Array.isArray(fwd) ? fwd[0] : fwd;
    const first = raw?.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.socket?.remoteAddress || 'unknown';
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
