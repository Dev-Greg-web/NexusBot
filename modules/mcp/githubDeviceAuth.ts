import crypto from 'node:crypto';
import {
  deleteConnectorSecrets,
  getConnectorSecret,
  setConnectorSecret,
} from '../../shared/security/secrets.ts';

const GITHUB_NS = 'github-oauth';
const DEVICE_CODE_URL = 'https://github.com/login/device/code';
const ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const USER_API_URL = 'https://api.github.com/user';

interface ActiveDeviceFlow {
  id: string;
  clientId: string;
  deviceCode: string;
  intervalSec: number;
  expiresAtMs: number;
  nextPollAtMs: number;
}

const activeFlows = new Map<string, ActiveDeviceFlow>();

export function getGitHubClientId(): string {
  return (
    getConnectorSecret(GITHUB_NS, 'client_id') ||
    process.env.GITHUB_OAUTH_CLIENT_ID?.trim() ||
    ''
  );
}

export function saveGitHubClientId(clientId: string): void {
  setConnectorSecret(GITHUB_NS, 'client_id', clientId.trim());
}

export function getGitHubDeviceStatus(): {
  connected: boolean;
  accountLabel: string | null;
  hasClientId: boolean;
} {
  const token = getConnectorSecret(GITHUB_NS, 'access_token');
  const label = getConnectorSecret(GITHUB_NS, 'account_label');
  return {
    connected: Boolean(token),
    accountLabel: token ? (label || 'GitHub') : null,
    hasClientId: Boolean(getGitHubClientId()),
  };
}

export function disconnectGitHubDevice(): void {
  const clientId = getConnectorSecret(GITHUB_NS, 'client_id');
  deleteConnectorSecrets(GITHUB_NS);
  if (clientId) setConnectorSecret(GITHUB_NS, 'client_id', clientId);
}

export async function startGitHubDeviceFlow(clientIdOverride?: string): Promise<
  | {
      ok: true;
      deviceFlowId: string;
      userCode: string;
      verificationUri: string;
      expiresIn: number;
      interval: number;
    }
  | { ok: false; error: string }
> {
  const clientId = clientIdOverride?.trim() || getGitHubClientId();
  if (!clientId) {
    return {
      ok: false,
      error: 'Brak GITHUB_OAUTH_CLIENT_ID. Utwórz darmową GitHub OAuth App (Device Flow) i wpisz jej Client ID w panelu poniżej.',
    };
  }
  try {
    const res = await fetch(DEVICE_CODE_URL, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, scope: 'repo read:user' }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as {
      device_code?: string;
      user_code?: string;
      verification_uri?: string;
      expires_in?: number;
      interval?: number;
      error_description?: string;
      error?: string;
    };
    if (!res.ok || !data.device_code || !data.user_code) {
      return { ok: false, error: data.error_description || data.error || `GitHub HTTP ${res.status}` };
    }
    const id = `ghd-${crypto.randomUUID().slice(0, 8)}`;
    const intervalSec = Math.max(5, Number(data.interval ?? 5));
    const expiresIn = Math.max(60, Number(data.expires_in ?? 900));
    activeFlows.set(id, {
      id,
      clientId,
      deviceCode: data.device_code,
      intervalSec,
      expiresAtMs: Date.now() + expiresIn * 1000,
      nextPollAtMs: Date.now() + intervalSec * 1000,
    });
    return {
      ok: true,
      deviceFlowId: id,
      userCode: data.user_code,
      verificationUri: data.verification_uri || 'https://github.com/login/device',
      expiresIn,
      interval: intervalSec,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Nie udało się rozpocząć GitHub Device Flow.' };
  }
}

export async function pollGitHubDeviceFlow(deviceFlowId: string): Promise<{
  status: 'pending' | 'connected' | 'expired' | 'error';
  accountLabel?: string;
  interval?: number;
  error?: string;
}> {
  const flow = activeFlows.get(deviceFlowId);
  if (!flow) return { status: 'error', error: 'Nie znaleziono sesji Device Flow.' };
  if (Date.now() > flow.expiresAtMs) {
    activeFlows.delete(deviceFlowId);
    return { status: 'expired', error: 'Kod Device Flow wygasł. Wygeneruj nowy.' };
  }
  if (Date.now() < flow.nextPollAtMs) {
    return { status: 'pending', interval: flow.intervalSec };
  }

  try {
    const res = await fetch(ACCESS_TOKEN_URL, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: flow.clientId,
        device_code: flow.deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      error?: string;
      error_description?: string;
      interval?: number;
    };
    if (data.error === 'authorization_pending') {
      flow.nextPollAtMs = Date.now() + flow.intervalSec * 1000;
      return { status: 'pending', interval: flow.intervalSec };
    }
    if (data.error === 'slow_down') {
      flow.intervalSec = Math.max(flow.intervalSec + 5, Number(data.interval ?? 10));
      flow.nextPollAtMs = Date.now() + flow.intervalSec * 1000;
      return { status: 'pending', interval: flow.intervalSec };
    }
    if (data.error === 'expired_token' || data.error === 'access_denied') {
      activeFlows.delete(deviceFlowId);
      return { status: 'expired', error: data.error_description || 'Autoryzacja odrzucona lub wygasła.' };
    }
    if (!res.ok || !data.access_token) {
      return { status: 'error', error: data.error_description || data.error || `HTTP ${res.status}` };
    }

    let accountLabel = 'GitHub';
    try {
      const userRes = await fetch(USER_API_URL, {
        headers: { Authorization: `Bearer ${data.access_token}`, 'User-Agent': 'NEXUS-App', Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(6_000),
      });
      if (userRes.ok) {
        const user = (await userRes.json()) as { login?: string };
        if (user.login) accountLabel = `@${user.login}`;
      }
    } catch { /* ignore */ }

    setConnectorSecret(GITHUB_NS, 'access_token', data.access_token);
    setConnectorSecret(GITHUB_NS, 'account_label', accountLabel);
    activeFlows.delete(deviceFlowId);
    return { status: 'connected', accountLabel };
  } catch (err) {
    return { status: 'error', error: err instanceof Error ? err.message : 'Błąd sprawdzania statusu GitHub.' };
  }
}
