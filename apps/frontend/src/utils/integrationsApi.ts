import { apiFetch } from './apiClient';

export interface GitHubDeviceStatus {
  connected: boolean;
  accountLabel: string | null;
  hasClientId: boolean;
}

export interface OAuthProviderStatus {
  id: string;
  name: string;
  kind: 'preset' | 'custom_mcp';
  connected: boolean;
  accountLabel: string | null;
  expiresAt: string | null;
  hasClientId: boolean;
  mcpServerUrl?: string;
}

export interface IntegrationsStatusResponse {
  github: GitHubDeviceStatus;
  providers: OAuthProviderStatus[];
}

export async function fetchIntegrationsOAuthStatus(): Promise<IntegrationsStatusResponse> {
  const res = await apiFetch('/api/integrations/oauth/status');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as IntegrationsStatusResponse;
}

export async function saveOAuthClientIdApi(providerId: string, clientId: string, clientSecret?: string): Promise<IntegrationsStatusResponse> {
  const res = await apiFetch('/api/integrations/oauth/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ providerId, clientId, clientSecret }),
  });
  const data = (await res.json().catch(() => ({}))) as IntegrationsStatusResponse & { error?: string };
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export async function startOAuthFlowApi(providerId: string, clientId?: string): Promise<{ authorizeUrl: string; state: string }> {
  const res = await apiFetch('/api/integrations/oauth/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ providerId, clientId }),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; authorizeUrl?: string; state?: string; error?: string };
  if (!res.ok || !data.authorizeUrl) throw new Error(data.error || `HTTP ${res.status}`);
  return { authorizeUrl: data.authorizeUrl, state: data.state || '' };
}

export async function disconnectOAuthApi(providerId: string): Promise<void> {
  await apiFetch('/api/integrations/oauth/disconnect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ providerId }),
  });
}

export async function addCustomMcpServerApi(payload: {
  name: string;
  mcpServerUrl: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
}): Promise<{ providers: OAuthProviderStatus[] }> {
  const res = await apiFetch('/api/integrations/mcp/custom', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as { providers?: OAuthProviderStatus[]; error?: string };
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return { providers: data.providers ?? [] };
}

export async function startGitHubDeviceFlowApi(clientId?: string): Promise<{
  deviceFlowId: string;
  userCode: string;
  verificationUri: string;
  interval: number;
}> {
  const res = await apiFetch('/api/integrations/github/device/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    deviceFlowId?: string;
    userCode?: string;
    verificationUri?: string;
    interval?: number;
    error?: string;
  };
  if (!res.ok || !data.deviceFlowId || !data.userCode) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return {
    deviceFlowId: data.deviceFlowId,
    userCode: data.userCode,
    verificationUri: data.verificationUri || 'https://github.com/login/device',
    interval: data.interval || 5,
  };
}

export async function pollGitHubDeviceFlowApi(deviceFlowId: string): Promise<{
  status: 'pending' | 'connected' | 'expired' | 'error';
  accountLabel?: string;
  error?: string;
}> {
  const res = await apiFetch('/api/integrations/github/device/poll', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceFlowId }),
  });
  return (await res.json()) as { status: 'pending' | 'connected' | 'expired' | 'error'; accountLabel?: string; error?: string };
}

export async function disconnectGitHubApi(): Promise<void> {
  await apiFetch('/api/integrations/github/device', { method: 'DELETE' });
}
