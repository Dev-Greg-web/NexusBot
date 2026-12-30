import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isAuthorizedCompanionRequest } from './companionAuth.ts';

export const SESSION_COOKIE_NAME = 'nexus_session';
export const CSRF_HEADER_NAME = 'x-nexus-csrf';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 200;

interface LocalSession {
  csrfToken: string;
  createdAt: number;
  expiresAt: number;
}

const sessions = new Map<string, LocalSession>();

function pruneExpiredSessions(now = Date.now()): void {
  for (const [sid, session] of sessions) {
    if (session.expiresAt <= now) {
      sessions.delete(sid);
    }
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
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
    if (key) {
      try { out[key] = decodeURIComponent(val); } catch { out[key] = val; }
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

export function issueLocalSession(res: ServerResponse, ttlMs = SESSION_TTL_MS): { csrfToken: string; expiresAt: number } {
  const now = Date.now();
  pruneExpiredSessions(now);
  const sid = randomBytes(32).toString('hex');
  const csrfToken = randomBytes(32).toString('hex');
  const expiresAt = now + Math.max(1_000, ttlMs);
  sessions.set(sid, { csrfToken, createdAt: now, expiresAt });
  const maxAgeSec = Math.max(1, Math.floor(ttlMs / 1000));
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}`,
  );
  return { csrfToken, expiresAt };
}

export function revokeLocalSession(req: IncomingMessage, res: ServerResponse): void {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[SESSION_COOKIE_NAME];
  if (sid) sessions.delete(sid);
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
  );
}

export function validateSessionAndCsrf(req: IncomingMessage, now = Date.now()): boolean {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[SESSION_COOKIE_NAME];
  if (!sid) return false;
  const session = sessions.get(sid);
  if (!session) return false;
  if (session.expiresAt <= now) {
    sessions.delete(sid);
    return false;
  }
  const header = req.headers[CSRF_HEADER_NAME];
  const csrf = (Array.isArray(header) ? header[0] : header)?.trim() ?? '';
  if (!csrf) return false;
  return safeEqual(csrf, session.csrfToken);
}

export function isBrowserOriginatedRequest(req: IncomingMessage): boolean {
  if (req.headers.origin) return true;
  if (req.headers['sec-fetch-site']) return true;
  if (req.headers[CSRF_HEADER_NAME]) return true;
  const cookieHeader = Array.isArray(req.headers.cookie) ? req.headers.cookie.join(';') : (req.headers.cookie ?? '');
  if (cookieHeader.includes(`${SESSION_COOKIE_NAME}=`)) return true;
  return false;
}

export function validateSessionCookie(req: IncomingMessage, now = Date.now()): boolean {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[SESSION_COOKIE_NAME];
  if (!sid) return false;
  const session = sessions.get(sid);
  if (!session) return false;
  if (session.expiresAt <= now) {
    sessions.delete(sid);
    return false;
  }
  return true;
}

export function authorizeReadRequest(
  req: IncomingMessage,
): { ok: true } | { ok: false; status: number; error: string } {
  const tokenHeader = req.headers['x-nexus-token'];
  const providedToken = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader;
  if (typeof providedToken === 'string' && providedToken.length > 0) {
    if (isAuthorizedCompanionRequest(req)) return { ok: true };
    return { ok: false, status: 401, error: 'Invalid companion token.' };
  }

  if (isBrowserOriginatedRequest(req) || process.env.NEXUS_REQUIRE_AUTH === '1') {
    if (validateSessionCookie(req)) return { ok: true };
    return { ok: false, status: 401, error: 'Authentication required.' };
  }

  const remote = req.socket?.remoteAddress ?? '';
  if (remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1') {
    return { ok: true };
  }
  return { ok: false, status: 401, error: 'Unauthorized request.' };
}

export function authorizeStateChangingRequest(
  req: IncomingMessage,
): { ok: true } | { ok: false; status: number; error: string } {
  const tokenHeader = req.headers['x-nexus-token'];
  const providedToken = Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader;
  if (typeof providedToken === 'string' && providedToken.length > 0) {
    if (isAuthorizedCompanionRequest(req)) return { ok: true };
    return { ok: false, status: 401, error: 'Invalid companion token.' };
  }

  if (isBrowserOriginatedRequest(req) || process.env.NEXUS_REQUIRE_AUTH === '1') {
    if (validateSessionAndCsrf(req)) return { ok: true };
    return { ok: false, status: 401, error: 'Invalid or expired session/CSRF token.' };
  }

  const remote = req.socket?.remoteAddress ?? '';
  if (remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1') {
    return { ok: true };
  }
  return { ok: false, status: 401, error: 'Unauthorized request.' };
}

export function _clearSessionsForTest(): void {
  sessions.clear();
}
