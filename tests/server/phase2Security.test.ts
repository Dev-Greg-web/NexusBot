import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDatabase } from '../../shared/database/db/connection.ts';
import { createAppServer } from '../../apps/backend/index.ts';
import { getDefaultApprovedDirs, validateApprovedPath } from '../../modules/computer-use/localFileService.ts';
import {
  addApiKey,
  listKeysMeta,
  VaultCorruptedError,
  withVaultLock,
} from '../../shared/security/secrets.ts';
import { getOrCreateCompanionToken } from '../../shared/security/companionAuth.ts';
import { _clearSessionsForTest } from '../../shared/security/sessionAuth.ts';

function makeTempDir(prefix: string): string {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('Phase 2 Security & Vault Hardening (M0)', () => {
  let tmpDir = '';
  let baseUrl = '';
  let server: ReturnType<typeof createAppServer> | null = null;
  const origVaultPath = process.env.NEXUS_VAULT_PATH;
  const origKeyPath = process.env.NEXUS_MASTER_KEY_PATH;

  beforeAll(async () => {
    tmpDir = makeTempDir('nexus-p2-sec-');
    process.env.NEXUS_VAULT_PATH = path.join(tmpDir, 'vault.enc.json');
    process.env.NEXUS_MASTER_KEY_PATH = path.join(tmpDir, 'master.key');
    _clearSessionsForTest();
    server = createAppServer(path.join(tmpDir, 'test.db'));
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind server');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
    closeDatabase();
    if (origVaultPath === undefined) delete process.env.NEXUS_VAULT_PATH;
    else process.env.NEXUS_VAULT_PATH = origVaultPath;
    if (origKeyPath === undefined) delete process.env.NEXUS_MASTER_KEY_PATH;
    else process.env.NEXUS_MASTER_KEY_PATH = origKeyPath;
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('issues HttpOnly SameSite=Strict session and enforces CSRF on browser-originated mutations', async () => {
    const getSessRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Origin: 'http://127.0.0.1:5173' },
    });
    expect(getSessRes.status).toBe(405);
    const sessRes = await fetch(`${baseUrl}/api/auth/session`, {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1:5173' },
    });
    expect(sessRes.status).toBe(200);
    const setCookie = sessRes.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('nexus_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    const cookie = setCookie.split(';')[0];
    const { csrfToken } = (await sessRes.json()) as { csrfToken: string };
    expect(csrfToken.length).toBeGreaterThanOrEqual(32);

    // Browser mutation WITHOUT CSRF -> 401
    const noCsrf = await fetch(`${baseUrl}/api/memory/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5173', Cookie: cookie },
      body: JSON.stringify({ enabled: true }),
    });
    expect(noCsrf.status).toBe(401);

    // Browser mutation with INVALID CSRF -> 401
    const badCsrf = await fetch(`${baseUrl}/api/memory/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5173', Cookie: cookie, 'X-Nexus-Csrf': 'wrong' },
      body: JSON.stringify({ enabled: true }),
    });
    expect(badCsrf.status).toBe(401);

    // Browser mutation with VALID session + CSRF -> 200
    const okRes = await fetch(`${baseUrl}/api/memory/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5173', Cookie: cookie, 'X-Nexus-Csrf': csrfToken },
      body: JSON.stringify({ enabled: true }),
    });
    expect(okRes.status).toBe(200);

    // Logout invalidates session
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1:5173', Cookie: cookie, 'X-Nexus-Csrf': csrfToken },
    });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await fetch(`${baseUrl}/api/memory/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5173', Cookie: cookie, 'X-Nexus-Csrf': csrfToken },
      body: JSON.stringify({ enabled: false }),
    });
    expect(afterLogout.status).toBe(401);
  });

  it('allows valid companion token on state-changing routes and rejects invalid token', async () => {
    const token = getOrCreateCompanionToken();
    const bad = await fetch(`${baseUrl}/api/memory/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-nexus-token': 'invalid-token' },
      body: JSON.stringify({ enabled: true }),
    });
    expect(bad.status).toBe(401);

    const ok = await fetch(`${baseUrl}/api/memory/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-nexus-token': token },
      body: JSON.stringify({ enabled: true }),
    });
    expect(ok.status).toBe(200);
  });

  it('performs atomic serialized vault writes and throws VaultCorruptedError without overwriting malformed files', async () => {
    await Promise.all([
      withVaultLock(() => addApiKey('openrouter', 'K1', `sk-or-${randomBytes(8).toString('hex')}`)),
      withVaultLock(() => addApiKey('openrouter', 'K2', `sk-or-${randomBytes(8).toString('hex')}`)),
      withVaultLock(() => addApiKey('openrouter', 'K3', `sk-or-${randomBytes(8).toString('hex')}`)),
    ]);
    const metas = listKeysMeta('openrouter');
    expect(metas.length).toBe(3);

    // Corrupt vault JSON -> must throw VaultCorruptedError and preserve raw file
    const corruptVault = path.join(tmpDir, 'corrupt-vault.json');
    const corruptKey = path.join(tmpDir, 'corrupt-master.key');
    writeFileSync(corruptVault, '{ broken json', 'utf8');
    writeFileSync(corruptKey, 'not-hex', 'utf8');
    process.env.NEXUS_VAULT_PATH = corruptVault;
    process.env.NEXUS_MASTER_KEY_PATH = corruptKey;

    expect(() => listKeysMeta('gemini')).toThrow(VaultCorruptedError);
    expect(readFileSync(corruptVault, 'utf8')).toBe('{ broken json');
    expect(existsSync(corruptKey)).toBe(true);
    expect(readFileSync(corruptKey, 'utf8')).toBe('not-hex');

    // Restore valid paths
    process.env.NEXUS_VAULT_PATH = path.join(tmpDir, 'vault.enc.json');
    process.env.NEXUS_MASTER_KEY_PATH = path.join(tmpDir, 'master.key');
  });

  it('enforces Windows filesystem boundaries: excludes NEXUS repo, blocks UNC, device paths, non-C: system roots, and ADS', () => {
    const defaults = getDefaultApprovedDirs();
    const repoLower = path.resolve(process.cwd()).toLowerCase();
    expect(defaults.some((d) => path.resolve(d).toLowerCase() === repoLower)).toBe(false);

    // allowAllUserDirs still blocks NEXUS repo root and paths outside os.homedir()
    expect(() =>
      validateApprovedPath(path.join(process.cwd(), 'package.json'), defaults, { allowAllUserDirs: true }),
    ).toThrow(/NEXUS repository/i);
    expect(() =>
      validateApprovedPath('Z:\\external\\secret.txt', defaults, { allowAllUserDirs: true }),
    ).toThrow(/outside your user home directory/i);

    // Blocks UNC, device namespace, non-C: system directories, and NTFS ADS
    expect(() => validateApprovedPath('\\\\server\\share\\file.txt', defaults)).toThrow(/UNC|device/i);
    expect(() => validateApprovedPath('\\\\?\\C:\\temp\\file.txt', defaults)).toThrow(/UNC|device/i);
    expect(() => validateApprovedPath('D:\\Windows\\System32\\cmd.exe', defaults)).toThrow(/protected/i);
    expect(() => validateApprovedPath(path.join(os.homedir(), 'Desktop', 'note.txt:hidden'), defaults)).toThrow(/Alternate Data Streams/i);
  });
});
