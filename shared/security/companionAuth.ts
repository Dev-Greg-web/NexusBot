import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { resolve } from 'node:path';
import { getRuntimeConfig } from '../config/runtimeMode.ts';

let cachedTokenPath: string | null = null;
let cachedToken: string | null = null;

function resolveDefaultTokenPath(): string {
  return process.env.NEXUS_COMPANION_TOKEN_PATH || resolve(process.cwd(), '.nexus-companion.token');
}

export function getOrCreateCompanionToken(customPath?: string): string {
  if (!customPath && getRuntimeConfig().isCloud) {
    const envToken = process.env.NEXUS_API_TOKEN?.trim();
    if (envToken) return envToken;
    if (!cachedToken || cachedTokenPath !== '__cloud_ephemeral__') {
      cachedTokenPath = '__cloud_ephemeral__';
      cachedToken = randomBytes(32).toString('hex');
    }
    return cachedToken;
  }
  const targetPath = customPath ?? resolveDefaultTokenPath();
  if (cachedToken && cachedTokenPath === targetPath) return cachedToken;
  if (existsSync(targetPath)) {
    const raw = readFileSync(targetPath, 'utf8').trim();
    if (/^[a-f0-9]{64}$/i.test(raw)) {
      cachedTokenPath = targetPath;
      cachedToken = raw;
      return raw;
    }
  }
  const token = randomBytes(32).toString('hex');
  writeFileSync(targetPath, token, { mode: 0o600 });
  cachedTokenPath = targetPath;
  cachedToken = token;
  return token;
}

export function hasValidCompanionToken(req: IncomingMessage, customPath?: string): boolean {
  const header = req.headers['x-nexus-token'];
  const provided = Array.isArray(header) ? header[0] : header;
  if (typeof provided !== 'string' || !provided.trim()) return false;
  const expected = getOrCreateCompanionToken(customPath);
  const a = Buffer.from(provided.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isAuthorizedCompanionRequest(req: IncomingMessage, customPath?: string): boolean {
  const header = req.headers['x-nexus-token'];
  const provided = Array.isArray(header) ? header[0] : header;
  if (typeof provided === 'string' && provided.length > 0) {
    return hasValidCompanionToken(req, customPath);
  }

  // Reject browser-originated requests without a valid token (prevents CSWSH/CSRF from localhost ports).
  const originHeader = req.headers.origin;
  const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  if (typeof origin === 'string' && origin.trim().length > 0) {
    return false;
  }

  if (process.env.NEXUS_REQUIRE_AUTH === '1') return false;

  // Only when both x-nexus-token and Origin are absent, allow direct loopback callers.
  const remote = req.socket?.remoteAddress ?? '';
  return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
}
