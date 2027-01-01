import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { connect } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExpensiveRequestLimiter, getClientIp, isExpensiveRoute } from '../../apps/backend/httpSecurity.ts';
import { createAppServer } from '../../apps/backend/index.ts';
import * as cloudAuth from '../../shared/security/cloudAuth.ts';
import { isPlaceholderSecret, validateStartupEnv } from '../../shared/config/loadEnv.ts';
import { _clearCloudSessionsForTest, authorizeCloudRequest, CLOUD_CSRF_HEADER, issueCloudSession } from '../../shared/security/cloudAuth.ts';
import { attachLiveWsServer } from '../../modules/nexus-live/liveWsServer.ts';

function mockReq(method: string, headers: Record<string, string> = {}, remoteAddress = '127.0.0.1'): IncomingMessage {
  return {
    method,
    headers,
    socket: { remoteAddress },
  } as unknown as IncomingMessage;
}

describe('Sprint 3.5 — Cloud Auth CSRF, Trusted IP, Placeholders, 5xx Masking & Live WS 503', () => {
  const prevEnv = { ...process.env };

  beforeEach(() => {
    _clearCloudSessionsForTest();
  });

  afterEach(() => {
    process.env = { ...prevEnv };
    vi.restoreAllMocks();
  });

  it('rejects mutating Cloud requests when X-Nexus-Csrf header is missing or mismatched', () => {
    const headersMap = new Map<string, string>();
    const mockRes = {
      setHeader(k: string, v: string) {
        headersMap.set(k.toLowerCase(), v);
      },
    } as unknown as ServerResponse;

    const session = issueCloudSession(mockReq('POST'), mockRes);
    const cookieHeader = (headersMap.get('set-cookie') ?? '').split(';')[0] ?? '';
    const env = { NEXUS_ADMIN_PASSWORD: 'strong-real-password-123' } as NodeJS.ProcessEnv;

    const missingCsrf = authorizeCloudRequest(mockReq('POST', { cookie: cookieHeader }), env);
    expect(missingCsrf.ok).toBe(false);
    if (!missingCsrf.ok) expect(missingCsrf.status).toBe(403);

    const emptyCsrf = authorizeCloudRequest(mockReq('DELETE', { cookie: cookieHeader, [CLOUD_CSRF_HEADER]: '   ' }), env);
    expect(emptyCsrf.ok).toBe(false);
    if (!emptyCsrf.ok) expect(emptyCsrf.status).toBe(403);

    const wrongCsrf = authorizeCloudRequest(mockReq('PUT', { cookie: cookieHeader, [CLOUD_CSRF_HEADER]: 'wrong' }), env);
    expect(wrongCsrf.ok).toBe(false);
    if (!wrongCsrf.ok) expect(wrongCsrf.status).toBe(403);

    const validGet = authorizeCloudRequest(mockReq('GET', { cookie: cookieHeader }), env);
    expect(validGet.ok).toBe(true);

    const validPost = authorizeCloudRequest(
      mockReq('POST', { cookie: cookieHeader, [CLOUD_CSRF_HEADER]: session.csrfToken }),
      env,
    );
    expect(validPost.ok).toBe(true);
  });

  it('ignores spoofed leftmost X-Forwarded-For IP in Cloud mode and uses socket remoteAddress locally', () => {
    process.env.NEXUS_RUNTIME_MODE = 'local';
    expect(
      getClientIp(mockReq('POST', { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }, '127.0.0.1')),
    ).toBe('127.0.0.1');

    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    expect(
      getClientIp(mockReq('POST', { 'x-forwarded-for': '9.9.9.9, 203.0.113.42' }, '10.0.0.1')),
    ).toBe('203.0.113.42');

    expect(
      getClientIp(mockReq('POST', { 'cf-connecting-ip': '198.51.100.7', 'x-forwarded-for': '9.9.9.9, 203.0.113.42' }, '10.0.0.1')),
    ).toBe('198.51.100.7');
  });

  it('limits expensive routes by concurrency and sliding window', () => {
    expect(isExpensiveRoute('POST', '/api/chat')).toBe(true);
    expect(isExpensiveRoute('POST', '/api/artifacts')).toBe(true);
    expect(isExpensiveRoute('POST', '/api/motion/gemini-web/start')).toBe(true);
    expect(isExpensiveRoute('POST', '/api/workflows/wf-1/run')).toBe(true);
    expect(isExpensiveRoute('GET', '/api/health')).toBe(false);

    const limiter = createExpensiveRequestLimiter({ maxPerWindow: 2, windowMs: 10_000, maxConcurrent: 1 });
    const s1 = limiter.acquire('10.0.0.1', 1000);
    expect(s1.allowed).toBe(true);
    const sConcurrent = limiter.acquire('10.0.0.1', 1001);
    expect(sConcurrent.allowed).toBe(false);
    if (s1.allowed) s1.release();

    const s2 = limiter.acquire('10.0.0.1', 1002);
    expect(s2.allowed).toBe(true);
    if (s2.allowed) s2.release();

    const sWindow = limiter.acquire('10.0.0.1', 1003);
    expect(sWindow.allowed).toBe(false);

    const sAfterWindow = limiter.acquire('10.0.0.1', 12_000);
    expect(sAfterWindow.allowed).toBe(true);
  });

  it('rejects known secret placeholders in Cloud startup validation', () => {
    expect(isPlaceholderSecret('your_admin_password_here')).toBe(true);
    expect(isPlaceholderSecret('your_api_token_here')).toBe(true);
    expect(isPlaceholderSecret('changeme')).toBe(true);
    expect(isPlaceholderSecret('placeholder')).toBe(true);
    expect(isPlaceholderSecret('my-unique-prod-secret-987')).toBe(false);

    expect(() =>
      validateStartupEnv({
        NEXUS_RUNTIME_MODE: 'cloud',
        DATABASE_URL: 'postgresql://u:p@host:5432/db',
        NEXUS_ADMIN_PASSWORD: 'your_admin_password_here',
      }),
    ).toThrow(/placeholder/i);

    expect(() =>
      validateStartupEnv({
        NEXUS_RUNTIME_MODE: 'cloud',
        DATABASE_URL: 'postgresql://u:p@host:5432/db',
        NEXUS_API_TOKEN: 'your_api_token_here',
      }),
    ).toThrow(/placeholder/i);
  });

  it('returns 503 unavailable_in_cloud on NEXUS Live WebSocket upgrade in Cloud mode', async () => {
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    const server = createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    const wsHandle = attachLiveWsServer({ server });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const responseText = await new Promise<string>((resolve, reject) => {
        const sock = connect(port, '127.0.0.1', () => {
          sock.write(
            `GET /api/live/ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
          );
        });
        let data = '';
        sock.on('data', (chunk) => {
          data += chunk.toString('utf8');
        });
        sock.on('end', () => resolve(data));
        sock.on('error', reject);
      });

      expect(responseText).toContain('HTTP/1.1 503 Service Unavailable');
      expect(responseText).toContain('unavailable_in_cloud');
    } finally {
      await wsHandle.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('masks unhandled 5xx errors as generic Internal server error to clients', async () => {
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    process.env.NEXUS_ADMIN_PASSWORD = 'strong-real-password-123';
    process.env.NEXUS_DB_DRIVER = 'postgres';
    process.env.DATABASE_URL = 'postgresql://user:secretpass@127.0.0.1:1/nonexistent';
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(cloudAuth, 'authorizeCloudRequest').mockImplementation(() => {
      throw new Error('Sensitive stack detail postgresql://u:supersecret@db/main');
    });

    const server = createAppServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/memory/facts`);
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error?: string };
      expect(body.error).toBe('Internal server error');
      expect(consoleSpy).toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
