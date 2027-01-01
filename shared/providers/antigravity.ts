import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getRuntimeConfig } from '../config/runtimeMode.ts';
import type { CatalogModel, ProviderStatus, TestConnectionResult } from '../contracts/types.ts';

const execFileAsync = promisify(execFile);

function parseModelLines(stdout: string): string[] {
  return stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('Available') && !l.startsWith('---'))
    .map((l) => l.replace(/^[-*]\s+/, '').split(/\s{2,}|\t/)[0].trim())
    .filter(Boolean);
}

const AGY_STATUS_CACHE_TTL_MS = 30_000;
let cachedStatus: { at: number; value: ProviderStatus } | null = null;
let inFlightStatus: Promise<ProviderStatus> | null = null;

export function isAntigravityCachedReady(): boolean {
  if (getRuntimeConfig().isCloud) return false;
  return Boolean(
    cachedStatus &&
      Date.now() - cachedStatus.at < AGY_STATUS_CACHE_TTL_MS &&
      cachedStatus.value.status === 'connected',
  );
}

export async function getAntigravityStatus(opts?: { forceRefresh?: boolean }): Promise<ProviderStatus> {
  if (getRuntimeConfig().isCloud) {
    return {
      id: 'antigravity',
      name: 'Google Antigravity',
      authMethod: 'Official Local CLI (agy)',
      status: 'not_connected',
      configured: false,
      source: 'none',
      message: 'unavailable_in_cloud: AntiGravity CLI (agy) is available only in local desktop mode.',
    };
  }
  const now = Date.now();
  if (!opts?.forceRefresh && cachedStatus && now - cachedStatus.at < AGY_STATUS_CACHE_TTL_MS) {
    return cachedStatus.value;
  }
  if (inFlightStatus) return inFlightStatus;
  inFlightStatus = (async () => {
    try {
      const { stdout } = await execFileAsync('agy', ['models'], { timeout: 8000 });
      const models = parseModelLines(stdout);
      const value: ProviderStatus = {
        id: 'antigravity',
        name: 'Google Antigravity',
        authMethod: 'Official Local CLI (agy)',
        status: models.length > 0 ? 'connected' : 'not_connected',
        configured: models.length > 0,
        source: models.length > 0 ? 'cli' : 'none',
        modelCount: models.length || undefined,
        message:
          models.length > 0
            ? `CLI detected (${models.length} models listed).`
            : 'agy CLI found, but no models returned. Sign in via Antigravity first.',
      };
      cachedStatus = { at: Date.now(), value };
      return value;
    } catch {
      const value: ProviderStatus = {
        id: 'antigravity',
        name: 'Google Antigravity',
        authMethod: 'Official Local CLI (agy)',
        status: 'not_connected',
        configured: false,
        source: 'none',
        message:
          'Official agy CLI not available or timed out. Install and authenticate Antigravity locally.',
      };
      cachedStatus = { at: Date.now(), value };
      return value;
    } finally {
      inFlightStatus = null;
    }
  })();
  return inFlightStatus;
}

export async function fetchAntigravityModels(): Promise<CatalogModel[]> {
  if (getRuntimeConfig().isCloud) return [];
  const { stdout } = await execFileAsync('agy', ['models'], { timeout: 6000 });
  return parseModelLines(stdout).map((id) => ({
    provider: 'antigravity' as const,
    id,
    displayName: id,
    pricingInput: null,
    pricingOutput: null,
    isFree: false,
    available: true,
    supportsStreaming: true,
    capabilities: ['cli'],
  }));
}

export interface AntigravityInvocation {
  args: string[];
  stdinPayload: string;
}

/**
 * Builds an agy CLI 1.6.7 non-interactive invocation that passes prompts via
 * stdin (stream-json NDJSON) so long system context + history never trigger
 * Windows `spawn ENAMETOOLONG`.
 */
export function buildAntigravityInvocation(prompt: string, modelId?: string): AntigravityInvocation {
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json'];
  if (modelId && modelId !== 'default') {
    args.push('--model', modelId);
  }
  const stdinPayload = `${JSON.stringify({ event: 'user', message: { role: 'user', content: prompt } })}\n`;
  return { args, stdinPayload };
}

export async function testAntigravityConnection(): Promise<TestConnectionResult> {
  if (getRuntimeConfig().isCloud) {
    return {
      ok: false,
      message: 'unavailable_in_cloud: AntiGravity CLI (agy) is available only in local desktop mode.',
      latencyMs: 0,
    };
  }
  const start = Date.now();
  const status = await getAntigravityStatus();
  return {
    ok: status.status === 'connected',
    message: status.message ?? 'Not connected.',
    latencyMs: Date.now() - start,
    modelCount: status.modelCount,
  };
}
