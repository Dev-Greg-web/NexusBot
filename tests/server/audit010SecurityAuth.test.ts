import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isProtectedPath, validateApprovedPath } from '../../modules/computer-use/localFileService.ts';
import { closeDatabase } from '../../shared/database/db/connection.ts';
import { createAppServer } from '../../apps/backend/index.ts';
import { _clearSessionsForTest } from '../../shared/security/sessionAuth.ts';

describe('AUDIT-010: protected secret dirs, POST-only session & sensitive GET auth', () => {
  let server: Server;
  let baseUrl: string;
  let origRequireAuth: string | undefined;

  beforeEach(async () => {
    origRequireAuth = process.env.NEXUS_REQUIRE_AUTH;
    delete process.env.NEXUS_REQUIRE_AUTH;
    _clearSessionsForTest();
    server = createAppServer(':memory:');
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    if (origRequireAuth === undefined) delete process.env.NEXUS_REQUIRE_AUTH;
    else process.env.NEXUS_REQUIRE_AUTH = origRequireAuth;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDatabase();
  });

  it('blocks .ssh, .aws, and .gnupg directories and files with casing/separator/trailing-dot variants', () => {
    const paths = [
      'C:\\Users\\alice\\.ssh',
      'C:\\Users\\alice\\.ssh\\',
      'C:\\Users\\alice\\.ssh\\id_rsa',
      'C:\\Users\\alice\\.SSH\\known_hosts',
      'C:\\Users\\alice\\.ssh.',
      'C:\\Users\\alice\\.aws',
      'C:\\Users\\alice\\.aws\\credentials',
      'C:\\Users\\alice\\.aws\\sso\\cache\\token.json',
      'C:\\Users\\alice\\.gnupg',
      'C:\\Users\\alice\\.gnupg\\secring.gpg',
      'C:\\Users\\alice\\.GNUPG\\',
    ];
    for (const p of paths) {
      expect(isProtectedPath(p), `Expected protected: ${p}`).toBe(true);
      expect(() => validateApprovedPath(p, ['C:\\Users\\alice'])).toThrow(/Access denied/i);
    }
  });

  it('enforces POST-only /api/auth/session and protects sensitive GET endpoints', async () => {
    const getSess = await fetch(`${baseUrl}/api/auth/session`);
    expect(getSess.status).toBe(405);
    expect(getSess.headers.get('allow')).toBe('POST');

    // Cross-origin GET blocked
    const xOrigin = await fetch(`${baseUrl}/api/agents`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(xOrigin.status).toBe(403);

    // Cross-site GET blocked
    const xSite = await fetch(`${baseUrl}/api/providers/status`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(xSite.status).toBe(403);

    // Browser-originated GET without session cookie -> 401
    const unauthBrowser = await fetch(`${baseUrl}/api/agents`, {
      headers: { 'Sec-Fetch-Site': 'same-origin' },
    });
    expect(unauthBrowser.status).toBe(401);

    // Malformed Cookie percent-encoding must not crash with 500
    const badCookie = await fetch(`${baseUrl}/api/agents`, {
      headers: { 'Sec-Fetch-Site': 'same-origin', Cookie: 'nexus_session=%E0%A4%A' },
    });
    expect(badCookie.status).toBe(401);

    // NEXUS_REQUIRE_AUTH=1 blocks unauthenticated loopback GET
    process.env.NEXUS_REQUIRE_AUTH = '1';
    const unauthStrict = await fetch(`${baseUrl}/api/agents`);
    expect(unauthStrict.status).toBe(401);

    // POST /api/auth/session issues valid session cookie allowing sensitive GET
    const postSess = await fetch(`${baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1:5173' },
    });
    expect(postSess.status).toBe(200);
    const cookie = (postSess.headers.get('set-cookie') ?? '').split(';')[0];
    expect(cookie).toContain('nexus_session=');

    const authed = await fetch(`${baseUrl}/api/agents`, {
      headers: { Origin: 'http://127.0.0.1:5173', Cookie: cookie },
    });
    expect(authed.status).toBe(200);
  });
});
