import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockFetchPublicHttp = vi.hoisted(() => vi.fn());
vi.mock('../../modules/browser/ssrfFetch.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../modules/browser/ssrfFetch.ts')>();
  mockFetchPublicHttp.mockImplementation(actual.fetchPublicHttp);
  return { ...actual, fetchPublicHttp: mockFetchPublicHttp };
});
import {
  generatePkcePair,
  getOAuthConnectionStatus,
  startMcpOAuthFlow,
} from '../../modules/mcp/mcpOAuthManager.ts';
import {
  deleteCustomOpenAiEndpoint,
  discoverCustomModels,
  listCustomOpenAiEndpoints,
  normalizeOpenAiBaseUrl,
  scanLocalAiServers,
  upsertCustomOpenAiEndpoint,
} from '../../modules/ai/customOpenAiEndpoints.ts';
import { runCheckScript } from '../../modules/missions/checkScriptRunner.ts';
import { setConnectorSecret } from '../../shared/security/secrets.ts';

const origMode = process.env.NEXUS_RUNTIME_MODE;
const origEndpointsPath = process.env.NEXUS_CUSTOM_ENDPOINTS_PATH;
const origVaultPath = process.env.NEXUS_SECRETS_PATH;

afterEach(() => {
  vi.restoreAllMocks();
  if (origMode === undefined) delete process.env.NEXUS_RUNTIME_MODE;
  else process.env.NEXUS_RUNTIME_MODE = origMode;
  if (origEndpointsPath === undefined) delete process.env.NEXUS_CUSTOM_ENDPOINTS_PATH;
  else process.env.NEXUS_CUSTOM_ENDPOINTS_PATH = origEndpointsPath;
  if (origVaultPath === undefined) delete process.env.NEXUS_SECRETS_PATH;
  else process.env.NEXUS_SECRETS_PATH = origVaultPath;
});

describe('Etap 2: OAuth 2.1 PKCE, Custom OpenAI Endpoints & Check-scripts', () => {
  it('generates valid S256 PKCE pairs and never exposes raw OAuth tokens in status', () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nx-oauth-test-'));
    process.env.NEXUS_SECRETS_PATH = path.join(tmpDir, 'vault.enc.json');
    try {
      const pkce = generatePkcePair();
      const expected = crypto.createHash('sha256').update(pkce.codeVerifier).digest('base64url');
      expect(pkce.method).toBe('S256');
      expect(pkce.codeChallenge).toBe(expected);

      setConnectorSecret('oauth-notion', 'access_token', 'secret_notion_tok_123456789');
      setConnectorSecret('oauth-notion', 'account_label', 'test-workspace');
      const status = getOAuthConnectionStatus({ id: 'notion', name: 'Notion', kind: 'preset' });
      expect(status.connected).toBe(true);
      expect(status.accountLabel).toBe('test-workspace');
      expect(JSON.stringify(status)).not.toContain('secret_notion_tok_123456789');

      const started = startMcpOAuthFlow({
        providerId: 'notion',
        redirectUri: 'http://127.0.0.1:8787/api/integrations/oauth/callback',
        clientIdOverride: 'cid-123',
      });
      expect(started.ok).toBe(true);
      if (started.ok) {
        expect(started.authorizeUrl).toContain('code_challenge_method=S256');
        expect(started.authorizeUrl).toContain(`code_challenge=${started.codeChallenge}`);
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates, stores (masked key), discovers models, and deletes custom OpenAI endpoints', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nx-ep-test-'));
    process.env.NEXUS_CUSTOM_ENDPOINTS_PATH = path.join(tmpDir, 'eps.json');
    process.env.NEXUS_SECRETS_PATH = path.join(tmpDir, 'vault.enc.json');
    try {
      expect(normalizeOpenAiBaseUrl('https://api.example.com/v1///')).toBe('https://api.example.com/v1');
      expect(() => normalizeOpenAiBaseUrl('ftp://invalid.host')).toThrow();

      const saved = upsertCustomOpenAiEndpoint({
        name: 'DeepSeek Test',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-test-deepseek-secret-9999',
        models: ['deepseek-chat'],
      });
      expect(saved.hasApiKey).toBe(true);
      expect(saved.maskedKey).not.toContain('deepseek-secret');
      expect(listCustomOpenAiEndpoints()).toHaveLength(1);

      mockFetchPublicHttp.mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        url: 'https://api.deepseek.com/v1/models',
        headers: {},
        body: Buffer.from(JSON.stringify({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] })),
        text: () => JSON.stringify({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] }),
        json: () => ({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] }),
      });
      const disc = await discoverCustomModels('https://api.deepseek.com/v1', 'sk-test');
      expect(disc.ok).toBe(true);
      expect(disc.models).toEqual(['deepseek-chat', 'deepseek-reasoner']);

      expect(deleteCustomOpenAiEndpoint(saved.id)).toBe(true);
      expect(listCustomOpenAiEndpoints()).toHaveLength(0);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('returns unavailable_in_cloud for local AI scan in cloud mode', async () => {
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    const res = await scanLocalAiServers();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe('unavailable_in_cloud');
  });

  it('checkScriptRunner handles wakeAgent false/true, timeout, cloud block, and http_json hash dedup', async () => {
    process.env.NEXUS_RUNTIME_MODE = 'local';
    const skipRes = await runCheckScript({
      mode: 'local_command',
      command: `node -e "console.log(JSON.stringify({wakeAgent:false,reason:'brak zmian'}))"`,
    });
    expect(skipRes.wakeAgent).toBe(false);
    expect(skipRes.reason).toContain('brak zmian');

    const wakeRes = await runCheckScript({
      mode: 'local_command',
      command: `node -e "console.log(JSON.stringify({wakeAgent:true,reason:'nowe dane'}))"`,
    });
    expect(wakeRes.wakeAgent).toBe(true);

    const timeoutRes = await runCheckScript({
      mode: 'local_command',
      command: `node -e "setTimeout(()=>{},5000)"`,
      timeoutMs: 1000,
    });
    expect(timeoutRes.wakeAgent).toBe(false);
    expect(timeoutRes.error).toBe('TIMEOUT');

    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    const cloudCmd = await runCheckScript({ mode: 'local_command', command: 'echo ok' });
    expect(cloudCmd.wakeAgent).toBe(false);
    expect(cloudCmd.error).toBe('unavailable_in_cloud');

    const ssrf = await runCheckScript({ mode: 'http_json', url: 'http://127.0.0.1:8787/api/health' });
    expect(ssrf.wakeAgent).toBe(false);
    expect(ssrf.error).toBe('SSRF_BLOCKED');

    const statusPayload = JSON.stringify({ data: { version: '2.0.0' } });
    mockFetchPublicHttp.mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      url: 'https://example.com/status.json',
      headers: {},
      body: Buffer.from(statusPayload),
      text: () => statusPayload,
      json: () => JSON.parse(statusPayload),
    });
    const first = await runCheckScript({ mode: 'http_json', url: 'https://example.com/status.json', jsonPath: 'data.version' });
    expect(first.wakeAgent).toBe(true);
    expect(first.hash).toBeTruthy();

    const second = await runCheckScript(
      { mode: 'http_json', url: 'https://example.com/status.json', jsonPath: 'data.version' },
      first.hash,
    );
    expect(second.wakeAgent).toBe(false);
  });
});
