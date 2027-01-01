import crypto from 'node:crypto';
import { fetchPublicHttp } from '../browser/ssrfFetch.ts';
import { assertPublicHttpUrl } from '../browser/ssrfGuard.ts';
import {
  deleteConnectorSecrets,
  getConnectorSecret,
  setConnectorSecret,
} from '../../shared/security/secrets.ts';

export type OAuthProviderPresetId = 'notion' | 'linear' | 'google';

export interface OAuthProviderSpec {
  id: string;
  name: string;
  kind: 'preset' | 'custom_mcp';
  authorizationEndpoint: string;
  tokenEndpoint: string;
  scopes: string[];
  mcpServerUrl?: string;
}

export interface RedactedOAuthStatus {
  id: string;
  name: string;
  kind: 'preset' | 'custom_mcp';
  connected: boolean;
  accountLabel: string | null;
  expiresAt: string | null;
  hasClientId: boolean;
  mcpServerUrl?: string;
}

interface PendingFlow {
  state: string;
  providerId: string;
  codeVerifier: string;
  redirectUri: string;
  tokenEndpoint: string;
  clientId: string;
  clientSecret?: string;
  createdAt: number;
}

interface CustomMcpRecord {
  id: string;
  name: string;
  mcpServerUrl: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
}

const CUSTOM_REGISTRY_KEY = 'mcp-oauth-custom-registry';
const FLOW_TTL_MS = 10 * 60 * 1000;
const pendingFlows = new Map<string, PendingFlow>();

export const BUILTIN_OAUTH_PRESETS: Record<OAuthProviderPresetId, OAuthProviderSpec> = {
  notion: {
    id: 'notion',
    name: 'Notion (MCP OAuth)',
    kind: 'preset',
    authorizationEndpoint: 'https://api.notion.com/v1/oauth/authorize',
    tokenEndpoint: 'https://api.notion.com/v1/oauth/token',
    scopes: ['read_content', 'insert_content'],
    mcpServerUrl: 'https://mcp.notion.com/mcp',
  },
  linear: {
    id: 'linear',
    name: 'Linear (MCP OAuth)',
    kind: 'preset',
    authorizationEndpoint: 'https://linear.app/oauth/authorize',
    tokenEndpoint: 'https://api.linear.app/oauth/token',
    scopes: ['read', 'write'],
    mcpServerUrl: 'https://mcp.linear.app/mcp',
  },
  google: {
    id: 'google',
    name: 'Google (Gmail / Calendar / Drive)',
    kind: 'preset',
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    scopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/drive.readonly',
    ],
  },
};

function secretNs(providerId: string): string {
  return `oauth-${providerId}`;
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string; method: 'S256' } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge, method: 'S256' };
}

export function listCustomMcpServers(): CustomMcpRecord[] {
  const raw = getConnectorSecret(CUSTOM_REGISTRY_KEY, 'servers');
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as CustomMcpRecord[]) : [];
  } catch {
    return [];
  }
}

export async function addCustomMcpServer(input: {
  name: string;
  mcpServerUrl: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
}): Promise<CustomMcpRecord> {
  const url = input.mcpServerUrl.trim();
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('URL serwera MCP musi zaczynać się od http:// lub https://');
  }
  await assertPublicHttpUrl(url);
  const authEp = input.authorizationEndpoint?.trim() || undefined;
  const tokenEp = input.tokenEndpoint?.trim() || undefined;
  if (authEp) await assertPublicHttpUrl(authEp);
  if (tokenEp) await assertPublicHttpUrl(tokenEp);
  const existing = listCustomMcpServers();
  const id = `mcp-${crypto.createHash('sha256').update(url).digest('hex').slice(0, 8)}`;
  const record: CustomMcpRecord = {
    id,
    name: input.name.trim() || parsed.hostname,
    mcpServerUrl: url,
    authorizationEndpoint: authEp,
    tokenEndpoint: tokenEp,
  };
  const next = [...existing.filter((item) => item.id !== id), record];
  setConnectorSecret(CUSTOM_REGISTRY_KEY, 'servers', JSON.stringify(next));
  return record;
}

export function removeCustomMcpServer(id: string): void {
  const next = listCustomMcpServers().filter((item) => item.id !== id);
  setConnectorSecret(CUSTOM_REGISTRY_KEY, 'servers', JSON.stringify(next));
  deleteConnectorSecrets(secretNs(id));
}

export function saveOAuthClientConfig(providerId: string, clientId: string, clientSecret?: string): void {
  const ns = secretNs(providerId);
  if (clientId.trim()) setConnectorSecret(ns, 'client_id', clientId.trim());
  if (clientSecret?.trim()) setConnectorSecret(ns, 'client_secret', clientSecret.trim());
}

export function getOAuthConnectionStatus(spec: { id: string; name: string; kind: 'preset' | 'custom_mcp'; mcpServerUrl?: string }): RedactedOAuthStatus {
  const ns = secretNs(spec.id);
  const accessToken = getConnectorSecret(ns, 'access_token');
  const accountLabel = getConnectorSecret(ns, 'account_label');
  const expiresAt = getConnectorSecret(ns, 'expires_at');
  const envClientId = process.env[`${spec.id.toUpperCase()}_OAUTH_CLIENT_ID`]?.trim();
  const hasClientId = Boolean(getConnectorSecret(ns, 'client_id') || envClientId);
  return {
    id: spec.id,
    name: spec.name,
    kind: spec.kind,
    connected: Boolean(accessToken),
    accountLabel: accessToken ? (accountLabel || 'Połączone konto') : null,
    expiresAt: accessToken ? (expiresAt || null) : null,
    hasClientId,
    ...(spec.mcpServerUrl ? { mcpServerUrl: spec.mcpServerUrl } : {}),
  };
}

export function listOAuthConnections(): RedactedOAuthStatus[] {
  const presets = Object.values(BUILTIN_OAUTH_PRESETS).map((p) => getOAuthConnectionStatus(p));
  const custom = listCustomMcpServers().map((c) => getOAuthConnectionStatus({ ...c, kind: 'custom_mcp' }));
  return [...presets, ...custom];
}

export function startMcpOAuthFlow(opts: {
  providerId: string;
  redirectUri: string;
  clientIdOverride?: string;
}): { ok: true; authorizeUrl: string; state: string; codeChallenge: string; method: 'S256' } | { ok: false; error: string } {
  const now = Date.now();
  for (const [key, flow] of pendingFlows) {
    if (now - flow.createdAt > FLOW_TTL_MS) pendingFlows.delete(key);
  }
  const preset = BUILTIN_OAUTH_PRESETS[opts.providerId as OAuthProviderPresetId];
  const custom = preset ? null : listCustomMcpServers().find((c) => c.id === opts.providerId);
  const authEndpoint = preset?.authorizationEndpoint ?? custom?.authorizationEndpoint;
  const tokenEndpoint = preset?.tokenEndpoint ?? custom?.tokenEndpoint;
  if (!authEndpoint || !tokenEndpoint) {
    return { ok: false, error: 'Brak konfiguracji authorizationEndpoint / tokenEndpoint dla tego serwera MCP.' };
  }
  const ns = secretNs(opts.providerId);
  const clientId =
    opts.clientIdOverride?.trim() ||
    getConnectorSecret(ns, 'client_id') ||
    process.env[`${opts.providerId.toUpperCase()}_OAUTH_CLIENT_ID`]?.trim() ||
    '';
  if (!clientId) {
    return {
      ok: false,
      error: `Brak Client ID dla ${preset?.name ?? opts.providerId}. Wpisz własny Client ID w konfiguracji integracji.`,
    };
  }
  const clientSecret = getConnectorSecret(ns, 'client_secret') || undefined;
  const { codeVerifier, codeChallenge, method } = generatePkcePair();
  const state = crypto.randomBytes(16).toString('base64url');
  pendingFlows.set(state, {
    state,
    providerId: opts.providerId,
    codeVerifier,
    redirectUri: opts.redirectUri,
    tokenEndpoint,
    clientId,
    clientSecret,
    createdAt: now,
  });

  const url = new URL(authEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', opts.redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', method);
  if (preset?.scopes.length) url.searchParams.set('scope', preset.scopes.join(' '));
  return { ok: true, authorizeUrl: url.toString(), state, codeChallenge, method };
}

export async function handleMcpOAuthCallback(state: string, code: string): Promise<{ ok: boolean; providerId?: string; error?: string }> {
  const flow = pendingFlows.get(state);
  if (!flow) return { ok: false, error: 'Nieprawidłowy lub wygasły parametr state OAuth.' };
  pendingFlows.delete(state);
  if (Date.now() - flow.createdAt > FLOW_TTL_MS) {
    return { ok: false, error: 'Sesja OAuth wygasła — rozpocznij logowanie ponownie.' };
  }
  try {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: flow.redirectUri,
      client_id: flow.clientId,
      code_verifier: flow.codeVerifier,
    });
    if (flow.clientSecret) body.set('client_secret', flow.clientSecret);
    const res = await fetchPublicHttp(flow.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
      timeoutMs: 10_000,
    });
    const data = (() => {
      try { return res.json(); } catch { return {}; }
    })() as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error_description?: string;
      error?: string;
    };
    if (!res.ok || !data.access_token) {
      return { ok: false, error: data.error_description || data.error || `HTTP ${res.status} podczas wymiany tokenu.` };
    }
    const ns = secretNs(flow.providerId);
    setConnectorSecret(ns, 'access_token', data.access_token);
    if (data.refresh_token) setConnectorSecret(ns, 'refresh_token', data.refresh_token);
    if (typeof data.expires_in === 'number' && data.expires_in > 0) {
      setConnectorSecret(ns, 'expires_at', new Date(Date.now() + data.expires_in * 1000).toISOString());
    }
    setConnectorSecret(ns, 'account_label', `Połączono (${flow.providerId})`);
    return { ok: true, providerId: flow.providerId };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Błąd wymiany kodu OAuth.' };
  }
}

export function disconnectOAuthProvider(providerId: string): void {
  const ns = secretNs(providerId);
  setConnectorSecret(ns, 'access_token', '');
  setConnectorSecret(ns, 'refresh_token', '');
  setConnectorSecret(ns, 'expires_at', '');
  setConnectorSecret(ns, 'account_label', '');
}
