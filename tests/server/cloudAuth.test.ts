import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createAppServer } from '../../apps/backend/index.ts';
import { _clearCloudSessionsForTest } from '../../shared/security/cloudAuth.ts';

let server: Server | null = null;
const envBackup: Record<string, string | undefined> = {};
const ENV_KEYS = [
  'NEXUS_RUNTIME_MODE',
  'NEXUS_ADMIN_PASSWORD',
  'NEXUS_API_TOKEN',
  'NEXUS_ALLOWED_ORIGINS',
  'DATABASE_URL',
  'RENDER',
];

function snapshotEnv() {
  for (const k of ENV_KEYS) envBackup[k] = process.env[k];
}

function restoreEnv() {
  for (const k of ENV_KEYS) {
    if (envBackup[k] === undefined) delete process.env[k];
    else process.env[k] = envBackup[k];
  }
}

async function startCloudServer(): Promise<string> {
  server = createAppServer(':memory:');
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Unexpected server address');
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  _clearCloudSessionsForTest();
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  }
  restoreEnv();
});

describe('cloudAuth & CORS protection in cloud mode', () => {
  it('allows public GET /api/health without auth while blocking /api/* when auth is unconfigured (503)', async () => {
    snapshotEnv();
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    delete process.env.NEXUS_ADMIN_PASSWORD;
    delete process.env.NEXUS_API_TOKEN;
    delete process.env.DATABASE_URL;
    const base = await startCloudServer();

    const health = await fetch(`${base}/api/health`);
    expect(health.status).toBe(200);
    const body = (await health.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body.mode).toBe('cloud');

    const agents = await fetch(`${base}/api/agents`);
    expect(agents.status).toBe(503);
  });

  it('blocks /api/* without credentials (401), allows Bearer token, and supports password login cookie', async () => {
    snapshotEnv();
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    process.env.NEXUS_ADMIN_PASSWORD = 'super-secret-password';
    process.env.NEXUS_API_TOKEN = 'tok-cloud-123456';
    process.env.NEXUS_ALLOWED_ORIGINS = 'https://nexus-app.onrender.com';
    delete process.env.DATABASE_URL;
    const base = await startCloudServer();

    // Unauthenticated request -> 401
    expect((await fetch(`${base}/api/agents`)).status).toBe(401);

    // Local session bootstrap is disabled in cloud mode -> 403
    expect((await fetch(`${base}/api/auth/session`, { method: 'POST' })).status).toBe(403);

    // Bearer token works
    const bearerRes = await fetch(`${base}/api/agents`, {
      headers: { Authorization: 'Bearer tok-cloud-123456' },
    });
    expect(bearerRes.status).toBe(200);

    // Wrong password rejected
    const badLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    expect(badLogin.status).toBe(401);

    // Correct password issues session cookie
    const okLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'super-secret-password' }),
    });
    expect(okLogin.status).toBe(200);
    const cookie = okLogin.headers.get('set-cookie')?.split(';')[0] ?? '';
    expect(cookie).toContain('nexus_cloud_session=');

    // Authenticated via session cookie
    const authedAgents = await fetch(`${base}/api/agents`, { headers: { Cookie: cookie } });
    expect(authedAgents.status).toBe(200);

    // Logout revokes session
    await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookie } });
    const afterLogout = await fetch(`${base}/api/agents`, { headers: { Cookie: cookie } });
    expect(afterLogout.status).toBe(401);
  });

  it('blocks disallowed cross-origin requests and allows origins listed in NEXUS_ALLOWED_ORIGINS', async () => {
    snapshotEnv();
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    process.env.NEXUS_API_TOKEN = 'tok-cors-123';
    process.env.NEXUS_ALLOWED_ORIGINS = 'https://allowed.onrender.com';
    delete process.env.DATABASE_URL;
    const base = await startCloudServer();

    const blocked = await fetch(`${base}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(blocked.status).toBe(403);

    const allowed = await fetch(`${base}/api/health`, {
      headers: { Origin: 'https://allowed.onrender.com' },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://allowed.onrender.com');
  });

  it('allows same-origin requests matching x-forwarded-host and marks session cookie Secure on HTTPS', async () => {
    snapshotEnv();
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    process.env.NEXUS_ADMIN_PASSWORD = 'render-password';
    delete process.env.NEXUS_ALLOWED_ORIGINS;
    delete process.env.DATABASE_URL;
    const base = await startCloudServer();

    const loginRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://nexos-app.onrender.com',
        'X-Forwarded-Host': 'nexos-app.onrender.com',
        'X-Forwarded-Proto': 'https',
      },
      body: JSON.stringify({ password: 'render-password' }),
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers.get('access-control-allow-origin')).toBe('https://nexos-app.onrender.com');
    const setCookie = loginRes.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Secure');
  });
});
