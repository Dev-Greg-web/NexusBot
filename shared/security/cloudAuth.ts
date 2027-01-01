import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RuntimeConfig } from '../config/runtimeMode.ts';

export const CLOUD_SESSION_COOKIE = 'nexus_cloud_session';
export const CLOUD_CSRF_HEADER = 'x-nexus-csrf';
const CLOUD_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CLOUD_SESSIONS = 200;

interface CloudSession {
  csrfToken: string;
  createdAt: number;
  expiresAt: number;
}

const cloudSessions = new Map<string, CloudSession>();

function pruneCloudSessions(now = Date.now()): void {
  for (const [sid, session] of cloudSessions) {
    if (session.expiresAt <= now) {
      cloudSessions.delete(sid);
    }
  }
  while (cloudSessions.size >= MAX_CLOUD_SESSIONS) {
    const oldest = cloudSessions.keys().next().value;
    if (!oldest) break;
    cloudSessions.delete(oldest);
  }
}

function parseCookies(cookieHeader: string | string[] | undefined): Record<string, string> {
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : (cookieHeader ?? '');
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function getHeader(req: IncomingMessage, name: string): string {
  const val = req.headers[name.toLowerCase()];
  if (Array.isArray(val)) return val[0]?.trim() ?? '';
  return val?.trim() ?? '';
}

export function isCloudAuthConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.NEXUS_ADMIN_PASSWORD?.trim() || env.NEXUS_API_TOKEN?.trim());
}

export function verifyCloudAdminPassword(
  password: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const expected = env.NEXUS_ADMIN_PASSWORD?.trim() ?? '';
  if (!expected || !password) return false;
  return safeEqual(password, expected);
}

export function verifyCloudApiToken(
  req: IncomingMessage,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const expected = env.NEXUS_API_TOKEN?.trim() ?? '';
  if (!expected) return false;

  const authHeader = getHeader(req, 'authorization');
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer && safeEqual(bearer, expected)) return true;
  }

  const nexusToken = getHeader(req, 'x-nexus-token');
  if (nexusToken && safeEqual(nexusToken, expected)) return true;

  return false;
}

export function issueCloudSession(
  req: IncomingMessage,
  res: ServerResponse,
  ttlMs = CLOUD_SESSION_TTL_MS,
): { ok: true; csrfToken: string; expiresAt: number } {
  const now = Date.now();
  pruneCloudSessions(now);
  const sid = randomBytes(32).toString('hex');
  const csrfToken = randomBytes(32).toString('hex');
  const expiresAt = now + Math.max(1_000, ttlMs);
  cloudSessions.set(sid, { csrfToken, createdAt: now, expiresAt });

  const maxAgeSec = Math.max(1, Math.floor(ttlMs / 1000));
  const proto = getHeader(req, 'x-forwarded-proto').toLowerCase();
  const isSecure = proto === 'https' || Boolean(process.env.RENDER);
  const secureFlag = isSecure ? '; Secure' : '';

  res.setHeader(
    'Set-Cookie',
    `${CLOUD_SESSION_COOKIE}=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${secureFlag}`,
  );
  return { ok: true, csrfToken, expiresAt };
}

export function revokeCloudSession(req: IncomingMessage, res: ServerResponse): void {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[CLOUD_SESSION_COOKIE];
  if (sid) cloudSessions.delete(sid);
  res.setHeader(
    'Set-Cookie',
    `${CLOUD_SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
  );
}

function getValidCloudSession(req: IncomingMessage, now = Date.now()): CloudSession | null {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[CLOUD_SESSION_COOKIE];
  if (!sid) return null;
  const session = cloudSessions.get(sid);
  if (!session) return null;
  if (session.expiresAt <= now) {
    cloudSessions.delete(sid);
    return null;
  }
  return session;
}

export function authorizeCloudRequest(
  req: IncomingMessage,
  env: NodeJS.ProcessEnv = process.env,
): { ok: true } | { ok: false; status: number; error: string } {
  if (!isCloudAuthConfigured(env)) {
    return {
      ok: false,
      status: 503,
      error: 'Cloud authentication not configured. Set NEXUS_ADMIN_PASSWORD or NEXUS_API_TOKEN.',
    };
  }

  if (verifyCloudApiToken(req, env)) {
    return { ok: true };
  }

  const session = getValidCloudSession(req);
  if (session) {
    const method = (req.method ?? 'GET').toUpperCase();
    const isMutating = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
    if (isMutating) {
      const csrf = getHeader(req, CLOUD_CSRF_HEADER);
      if (!csrf || !safeEqual(csrf, session.csrfToken)) {
        return { ok: false, status: 403, error: 'Missing or invalid CSRF token.' };
      }
    }
    return { ok: true };
  }

  return {
    ok: false,
    status: 401,
    error: 'Authentication required. Sign in via POST /api/auth/login or provide Bearer token.',
  };
}

function isOriginMatchingHost(origin: string, req: IncomingMessage): boolean {
  const host = (getHeader(req, 'x-forwarded-host') || getHeader(req, 'host')).split(',')[0]?.trim().toLowerCase();
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host.toLowerCase() === host;
  } catch {
    return false;
  }
}

export function applyCloudCors(
  req: IncomingMessage,
  res: ServerResponse,
  config: RuntimeConfig,
): { ok: true; preflightHandled?: boolean } | { ok: false; status: number; error: string } {
  const originRaw = getHeader(req, 'origin');
  const origin = originRaw.replace(/\/+$/, '');

  if (origin) {
    const allowedSet = new Set(config.allowedOrigins);
    const sameOrigin = isOriginMatchingHost(origin, req);
    if (!allowedSet.has(origin) && !sameOrigin) {
      return {
        ok: false,
        status: 403,
        error: 'Cross-origin request blocked by NEXUS_ALLOWED_ORIGINS.',
      };
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Nexus-Token, X-Nexus-Csrf');
    res.setHeader('Vary', 'Origin');
  }

  if ((req.method ?? '').toUpperCase() === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return { ok: true, preflightHandled: true };
  }

  return { ok: true };
}

export function _clearCloudSessionsForTest(): void {
  cloudSessions.clear();
}
