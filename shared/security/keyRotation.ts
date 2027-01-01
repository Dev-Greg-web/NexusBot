import { ProviderCallError } from '../providers/sse.ts';
import { getUsableKeys, listKeysMeta, markKeyCooldown, markKeyInvalid, markKeyUsed, updateApiKeyMeta, withVaultLock } from './secrets.ts';
import type { ProviderId } from '../contracts/types.ts';

const DEFAULT_COOLDOWN_SECONDS = 60;
const keyModelCooldowns = new Map<string, number>();

function keyModelCooldownKey(provider: ProviderId, keyId: string, modelId?: string): string {
  return modelId ? `${provider}:${keyId}:${modelId.toLowerCase()}` : `${provider}:${keyId}`;
}

export function isKeyModelOnCooldown(provider: ProviderId, keyId: string, modelId?: string): boolean {
  if (!modelId) return false;
  const until = keyModelCooldowns.get(keyModelCooldownKey(provider, keyId, modelId));
  if (!until) return false;
  if (until <= Date.now()) {
    keyModelCooldowns.delete(keyModelCooldownKey(provider, keyId, modelId));
    return false;
  }
  return true;
}

export function isZeroQuota429(message: string): boolean {
  return /\blimit\s*:\s*0\b/i.test(message) || /free_tier.*quota.*0/i.test(message);
}

export function clearKeyModelCooldownsForTests(): void {
  keyModelCooldowns.clear();
}

export function clearKeyCooldown(provider: ProviderId, keyId: string): void {
  const prefix = `${provider}:${keyId}`;
  for (const k of [...keyModelCooldowns.keys()]) {
    if (k === prefix || k.startsWith(`${prefix}:`)) {
      keyModelCooldowns.delete(k);
    }
  }
  if (keyId !== 'env' && !keyId.startsWith('env-')) {
    updateApiKeyMetaSafe(provider, keyId);
  }
}

function updateApiKeyMetaSafe(provider: ProviderId, keyId: string): void {
  updateApiKeyMeta(provider, keyId, { status: 'active', cooldownUntil: null, lastError: null });
}

function describeUnavailableKeysError(provider: ProviderId): string {
  const enabled = listKeysMeta(provider).filter((k) => k.enabled);
  if (enabled.length === 0) return `${provider} API key is not configured.`;
  const now = Date.now();
  const cooldowns = enabled.filter((k) => k.status === 'cooldown' && typeof k.cooldownUntil === 'number' && k.cooldownUntil > now);
  const invalids = enabled.filter((k) => k.status === 'invalid');
  if (cooldowns.length > 0) {
    const soonestMs = Math.min(...cooldowns.map((k) => k.cooldownUntil!));
    const waitSec = Math.max(1, Math.ceil((soonestMs - now) / 1000));
    if (invalids.length === 0) {
      return `All ${provider} API keys are on cooldown (next retry in ${waitSec}s).`;
    }
    return `${provider} API keys are unavailable (on cooldown or invalid; next retry in ${waitSec}s).`;
  }
  if (invalids.length === enabled.length) {
    return `All ${provider} API keys are invalid.`;
  }
  return `${provider} API key is not configured or all keys are on cooldown/invalid.`;
}

export async function runWithKeyRotation<T>(
  provider: ProviderId,
  fn: (apiKey: string, keyId: string, keyLabel: string) => Promise<T>,
  hasEmittedTokens: () => boolean,
  opts?: { skipKeyCooldownOn429?: boolean; modelId?: string },
): Promise<T> {
  const allKeys = getUsableKeys(provider);
  const keys = opts?.modelId
    ? allKeys.filter((k) => !isKeyModelOnCooldown(provider, k.id, opts.modelId))
    : allKeys;
  if (allKeys.length === 0) {
    if (provider === 'antigravity') {
      return fn('', 'cli', 'Local CLI');
    }
    if (provider === 'ollama') {
      return fn('', 'local', 'Ollama Local');
    }
    throw new ProviderCallError(describeUnavailableKeysError(provider), false, 401);
  }
  if (keys.length === 0) {
    throw new ProviderCallError(`All ${provider} API keys are temporarily on cooldown for model "${opts?.modelId}".`, true, 429);
  }

  let lastErr: unknown;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    try {
      const result = await fn(k.value, k.id, k.label);
      await withVaultLock(() => { markKeyUsed(provider, k.id); });
      return result;
    } catch (err) {
      lastErr = err;
      const status = err instanceof ProviderCallError ? err.status : undefined;
      const msg = err instanceof Error ? err.message : 'Request failed';
      const canSwitch = !hasEmittedTokens() && i + 1 < keys.length;

      if (status === 429) {
        if (opts?.skipKeyCooldownOn429) {
          throw err;
        }
        // Free-tier "limit: 0" applies to the model itself, not a single key — skip rotating keys and fail fast
        if (isZeroQuota429(msg)) {
          if (opts?.modelId) {
            keyModelCooldowns.set(keyModelCooldownKey(provider, k.id, opts.modelId), Date.now() + 3600 * 1000);
          }
          console.log(`[key-rotation] ${provider}: zero-quota 429 (limit: 0) on ${opts?.modelId ?? 'model'} -> skipping key rotation`);
          throw err;
        }
        if (opts?.modelId) {
          // Scope 429 cooldown precisely per (provider + key + model) so other models on the same key stay available
          keyModelCooldowns.set(keyModelCooldownKey(provider, k.id, opts.modelId), Date.now() + DEFAULT_COOLDOWN_SECONDS * 1000);
        } else {
          await withVaultLock(() => { markKeyCooldown(provider, k.id, DEFAULT_COOLDOWN_SECONDS, msg); });
        }
        if (canSwitch) {
          console.log(`[key-rotation] ${provider}: key #${i + 1} (${k.label}, 429 on ${opts?.modelId ?? 'all'}) -> switched to key #${i + 2} (${keys[i + 1].label})`);
          continue;
        }
      } else if (status === 401 || status === 403) {
        await withVaultLock(() => { markKeyInvalid(provider, k.id, msg); });
        if (canSwitch) {
          console.log(`[key-rotation] ${provider}: key #${i + 1} (${k.label}, ${status}) -> switched to key #${i + 2} (${keys[i + 1].label})`);
          continue;
        }
      }
      // Do NOT rotate keys on provider/model outages (500/502/503/504) or TTFT/stream timeouts;
      // let Smart Router fall back to the next healthy model/provider instead.
      throw err;
    }
  }
  throw lastErr;
}
