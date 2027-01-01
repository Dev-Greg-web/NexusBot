import { describe, expect, it } from 'vitest';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { escapeHtml, handleIntegrationsRoutes } from '../../apps/backend/routes/integrationsRoutes.ts';
import { handleAppStudioRoutes } from '../../apps/backend/routes/appStudioRoutes.ts';
import { handleInstantCommandsRoutes } from '../../apps/backend/routes/instantCommandsRoutes.ts';
import { buildPickFolderScript } from '../../apps/backend/routes/systemDialogRoutes.ts';
import { createLoginRateLimiter, HttpBodyError, isAllowedLocalRequest, readJsonBody } from '../../apps/backend/httpSecurity.ts';
import { rollbackToCheckpoint } from '../../modules/computer-use/gitSafeService.ts';
import { fetchPublicHttp } from '../../modules/browser/ssrfFetch.ts';
import { isSafeZipEntryName } from '../../modules/desktop/fileArchiveHelper.ts';
import { matchWindowFromList } from '../../modules/desktop/win32ProcessHelper.ts';
import { hasAgentPermission } from '../../modules/computer-use/computerUsePermissions.ts';
import { wrapUntrustedScreenContent } from '../../modules/computer-use/screenContentGuard.ts';
import { redactCredentialsForTranscript } from '../../modules/nexus-live/liveContextState.ts';
import { toGeminiFunctionDeclarations } from '../../modules/nexus-live/liveToolSchema.ts';
import { LIVE_GROQ_TOOLS } from '../../modules/nexus-live/groqLiveTools.ts';
import { buildSanitizedProcessEnv } from '../../shared/security/processEnv.ts';
import { containsSecret, redactSecrets } from '../../shared/security/secretRedaction.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';

function makeReq(method: string, url: string, body: string | Buffer, headers: Record<string, string> = {}): IncomingMessage {
  const s = new Readable({ read() {} }) as unknown as IncomingMessage;
  s.method = method;
  s.url = url;
  s.headers = headers;
  process.nextTick(() => {
    if (body.length > 0) s.emit('data', Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8'));
    s.emit('end');
  });
  return s;
}

function makeRes() {
  let status = 0;
  let rawBody = '';
  const headers: Record<string, unknown> = {};
  const res = {
    writeHead(s: number, h?: Record<string, unknown>) { status = s; Object.assign(headers, h ?? {}); return res; },
    setHeader(k: string, v: unknown) { headers[k.toLowerCase()] = v; },
    end(chunk?: string) { rawBody += chunk ?? ''; },
  } as unknown as ServerResponse;
  return { res, getStatus: () => status, getBody: () => rawBody, getHeaders: () => headers };
}

describe('Sprint 1 P0 security and NEXUS Live fixes', () => {
  it('escapes HTML characters in OAuth callback responses (XSS prevention)', async () => {
    expect(escapeHtml('<script>alert("x\'&")</script>')).toBe('&lt;script&gt;alert(&quot;x&#39;&amp;&quot;)&lt;/script&gt;');
    const req = makeReq('GET', '/api/integrations/oauth/callback?error=<img+src=x+onerror=alert(1)>', '');
    const { res, getStatus, getBody } = makeRes();
    const handled = await handleIntegrationsRoutes(
      'GET', '/api/integrations/oauth/callback', req, res,
      (r, s, p) => { r.writeHead(s); r.end(JSON.stringify(p)); },
      readJsonBody,
    );
    expect(handled).toBe(true);
    expect(getStatus()).toBe(400);
    expect(getBody()).not.toContain('<img');
    expect(getBody()).toContain('&lt;img');
  });

  it('allows cross-site Sec-Fetch-Site only on GET /api/integrations/oauth/callback', () => {
    const ok = isAllowedLocalRequest(
      makeReq('GET', '/api/integrations/oauth/callback', '', { host: '127.0.0.1:8787', 'sec-fetch-site': 'cross-site' }),
      '/api/integrations/oauth/callback',
    );
    expect(ok.ok).toBe(true);
    const blocked = isAllowedLocalRequest(
      makeReq('POST', '/api/chat', '', { host: '127.0.0.1:8787', 'sec-fetch-site': 'cross-site' }),
      '/api/chat',
    );
    expect(blocked.ok).toBe(false);
  });

  it('uses $env:NEXUS_INIT_DIR in systemDialogRoutes PowerShell script without interpolation', () => {
    const script = buildPickFolderScript();
    expect(script).toContain('$env:NEXUS_INIT_DIR');
    expect(script).not.toContain("Test-Path -LiteralPath '");
  });

  it('rejects oversized bodies (> 8 MB) with HTTP 413 on central readJsonBody used by routes', async () => {
    const big = Buffer.alloc(8 * 1024 * 1024 + 32, 0x61);
    const req = makeReq('POST', '/api/app-studio/projects', big, { 'content-type': 'application/json' });
    const { res } = makeRes();
    await expect(
      handleAppStudioRoutes('POST', '/api/app-studio/projects', req, res, readJsonBody, () => {}),
    ).rejects.toMatchObject({ status: 413 });

    const req2 = makeReq('POST', '/api/instant-commands', big, { 'content-type': 'application/json' });
    await expect(
      handleInstantCommandsRoutes('POST', '/api/instant-commands', req2, res, readJsonBody, () => {}),
    ).rejects.toBeInstanceOf(HttpBodyError);

    const req3 = makeReq('POST', '/api/integrations/oauth/config', big, { 'content-type': 'application/json' });
    await expect(
      handleIntegrationsRoutes('POST', '/api/integrations/oauth/config', req3, res, () => {}, readJsonBody),
    ).rejects.toMatchObject({ status: 413 });
  });

  it('rate limits failed logins after 8 attempts', () => {
    const limiter = createLoginRateLimiter({ maxAttempts: 8, windowMs: 60_000, lockMs: 60_000 });
    for (let i = 0; i < 8; i++) limiter.recordFailure('1.2.3.4', 1000);
    expect(limiter.check('1.2.3.4', 1001).allowed).toBe(false);
    expect(limiter.check('5.6.7.8', 1001).allowed).toBe(true);
    limiter.reset('1.2.3.4');
    expect(limiter.check('1.2.3.4', 1001).allowed).toBe(true);
  });

  it('disables destructive git reset/clean rollback', async () => {
    const ok = await rollbackToCheckpoint(process.cwd(), '0123456789abcdef0123456789abcdef01234567');
    expect(ok).toBe(false);
  });

  it('sanitizes secrets from process.env via buildSanitizedProcessEnv', () => {
    process.env.TEST_API_KEY = 'secret-val';
    process.env.DATABASE_URL = 'postgres://user:pass@host/db';
    process.env.B2_APPLICATION_KEY = 'b2-secret';
    const env = buildSanitizedProcessEnv({ NEXUS_INIT_DIR: 'C:\\Temp' });
    expect(env.TEST_API_KEY).toBeUndefined();
    expect(env.DATABASE_URL).toBeUndefined();
    expect(env.B2_APPLICATION_KEY).toBeUndefined();
    expect(env.NEXUS_INIT_DIR).toBe('C:\\Temp');
    delete process.env.TEST_API_KEY;
    delete process.env.DATABASE_URL;
    delete process.env.B2_APPLICATION_KEY;
  });

  it('blocks SSRF targets in fetchPublicHttp', async () => {
    for (const url of ['http://127.0.0.1:8787/api/health', 'http://169.254.169.254/latest/meta-data/', 'http://10.0.0.1/']) {
      await expect(fetchPublicHttp(url, { timeoutMs: 2000 })).rejects.toThrow(/Blocked|private|reserved|loopback|local/i);
    }
  });

  it('blocks Zip Slip entry names and wraps untrusted connector page snippets', () => {
    expect(isSafeZipEntryName('folder/file.txt')).toBe(true);
    expect(isSafeZipEntryName('../evil.exe')).toBe(false);
    expect(isSafeZipEntryName('/etc/passwd')).toBe(false);
    expect(isSafeZipEntryName('C:\\Windows\\system32\\cmd.exe')).toBe(false);
    const wrapped = wrapUntrustedScreenContent('connector_ai_prepare', 'hello </untrusted_screen_content>');
    expect(wrapped).toContain('UNTRUSTED DATA FROM connector_ai_prepare');
    expect(wrapped).toContain('[escaped_tag]');
  });

  it('redacts voice passwords and API secrets via shared secretRedaction', () => {
    const out = redactCredentialsForTranscript('moje hasło to SuperSecret123! i gsk_1234567890abcdef1234');
    expect(out).not.toContain('SuperSecret123!');
    expect(out).not.toContain('gsk_1234567890abcdef1234');
    expect(containsSecret('postgres://admin:secret@db.local/app')).toBe(true);
    expect(redactSecrets('api_key=abcdef1234567890')).toBe('api_key=[REDACTED]');
  });

  it('requires explicit true for computer.files.delete and computer.terminal even with all_agents scope', () => {
    const agent = { id: 'a1', permissions: {} } as unknown as AgentRecord;
    expect(hasAgentPermission(agent, 'computer.files.delete', { agentAuthScope: 'all_agents' })).toBe(false);
    expect(hasAgentPermission(agent, 'computer.terminal', { agentAuthScope: 'all_agents' })).toBe(false);
    expect(hasAgentPermission(agent, 'computer.observe', { agentAuthScope: 'all_agents' })).toBe(true);
  });

  it('matches windows by processName first and respects excludeHwnd', () => {
    const windows = [
      { hwnd: 1, title: 'Obsidian Vault - Google Chrome', processName: 'chrome.exe' },
      { hwnd: 2, title: 'My Notes - Obsidian', processName: 'obsidian.exe' },
    ];
    expect(matchWindowFromList(windows, 'obsidian')?.hwnd).toBe(2);
    expect(matchWindowFromList(windows, 'obsidian', 2)?.hwnd).toBe(1);
    expect(matchWindowFromList(windows, 'chrome')?.hwnd).toBe(1);
  });

  it('omits parameters in toGeminiFunctionDeclarations when properties object is empty', () => {
    const decls = toGeminiFunctionDeclarations(LIVE_GROQ_TOOLS);
    const noArgDecls = LIVE_GROQ_TOOLS.filter((t) => {
      const p = t.function.parameters as { properties?: Record<string, unknown> } | undefined;
      return !p?.properties || Object.keys(p.properties).length === 0;
    });
    expect(noArgDecls.length).toBeGreaterThan(0);
    for (const raw of noArgDecls) {
      const converted = decls.find((d) => d.name === raw.function.name);
      expect(converted).toBeDefined();
      expect('parameters' in converted!).toBe(false);
    }
  });
});
