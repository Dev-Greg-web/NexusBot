import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { getRuntimeConfig } from '../config/runtimeMode.ts';
import type { ProviderId, SecretProviderId } from '../contracts/types.ts';
import {
  clearMasterKeyCache,
  decryptPayload,
  encryptPayload,
  getVaultPath,
  maskApiKey,
  protectMasterKeyWithDpapi,
  VaultCorruptedError,
  withVaultLock,
  writeFileAtomic,
  type EncryptedPayload,
} from './secretsCrypto.ts';

export { clearMasterKeyCache, maskApiKey, protectMasterKeyWithDpapi, VaultCorruptedError, withVaultLock };
export { redactSecrets } from './secretRedaction.ts';
export type KeyStatus = 'active' | 'cooldown' | 'invalid';
export interface StoredKeyEntry {
  id: string; label: string; encrypted: EncryptedPayload; maskedKey: string;
  enabled: boolean; priority: number; status: KeyStatus;
  cooldownUntil?: number | null; lastError?: string | null; lastUsedAt?: string | null;
}
export interface ApiKeyMeta {
  id: string; label: string; maskedKey: string; enabled: boolean; priority: number;
  status: KeyStatus; cooldownUntil: number | null; lastError: string | null; lastUsedAt: string | null;
}
type VaultRaw = Partial<Record<ProviderId, EncryptedPayload | StoredKeyEntry[]>> & { connectors?: Record<string, EncryptedPayload> };
const ENV_MAP: Partial<Record<ProviderId, string>> = { gemini: 'GEMINI_API_KEY', groq: 'GROQ_API_KEY', openrouter: 'OPENROUTER_API_KEY' };

let vaultWriteDepth = 0;
const lastUsedAtCache = new Map<string, string>();

function isLegacyPayload(v: unknown): v is EncryptedPayload {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v) && 'iv' in v && 'tag' in v && 'data' in v);
}

function readVault(): VaultRaw {
  const vaultPath = getVaultPath();
  if (!existsSync(vaultPath)) return {};
  const raw = readFileSync(vaultPath, 'utf8');
  if (!raw.trim()) {
    throw new VaultCorruptedError(`Secret vault at "${vaultPath}" is empty/corrupted.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new VaultCorruptedError(
      `Secret vault at "${vaultPath}" contains malformed JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new VaultCorruptedError(`Secret vault at "${vaultPath}" must contain a JSON object.`);
  }
  return parsed as VaultRaw;
}

function writeVault(vault: VaultRaw): void {
  const vaultPath = getVaultPath();
  const isNew = !existsSync(vaultPath);
  vaultWriteDepth++;
  try {
    writeFileAtomic(vaultPath, JSON.stringify(vault, null, 2), isNew);
  } finally {
    vaultWriteDepth--;
  }
}

function getEnvSecrets(provider: ProviderId): string[] {
  const base = ENV_MAP[provider];
  if (!base) return [];
  const raw = [process.env[base], process.env[`${base}_2`], process.env[`${base}_3`]];
  const out: string[] = [];
  for (const v of raw) {
    for (const part of (v ?? '').split(',')) {
      const k = part.trim();
      if (k && !out.includes(k)) out.push(k);
    }
  }
  return out;
}
const toEnvEntries = (keys: string[], basePriority: number) =>
  keys.map((value, i) => ({ id: i === 0 ? 'env' : `env-${i + 1}`, label: keys.length === 1 ? 'ENV' : `ENV #${i + 1}`, value, priority: basePriority + i }));

function loadEntries(provider: ProviderId): StoredKeyEntry[] {
  const vault = readVault();
  const raw = vault[provider];
  if (Array.isArray(raw)) return raw;
  if (isLegacyPayload(raw)) {
    const plain = decryptPayload(raw);
    if (!plain) return [];
    return [{
      id: `key-${Date.now()}-default`,
      label: 'Default',
      encrypted: raw,
      maskedKey: maskApiKey(plain),
      enabled: true,
      priority: 0,
      status: 'active',
      cooldownUntil: null,
      lastError: null,
      lastUsedAt: null,
    }];
  }
  return [];
}

function saveEntries(provider: ProviderId, entries: StoredKeyEntry[]): void {
  const vault = readVault();
  vault[provider] = entries;
  writeVault(vault);
}

function toMeta(e: StoredKeyEntry): ApiKeyMeta {
  const now = Date.now();
  const cooledDown = e.status === 'cooldown' && typeof e.cooldownUntil === 'number' && e.cooldownUntil > now;
  const status: KeyStatus = cooledDown ? 'cooldown' : e.status === 'invalid' ? 'invalid' : 'active';
  return {
    id: e.id,
    label: e.label,
    maskedKey: e.maskedKey,
    enabled: e.enabled,
    priority: e.priority,
    status,
    cooldownUntil: cooledDown ? (e.cooldownUntil ?? null) : null,
    lastError: e.lastError ?? null,
    lastUsedAt: lastUsedAtCache.get(e.id) ?? e.lastUsedAt ?? null,
  };
}

export function listKeysMeta(provider: ProviderId): ApiKeyMeta[] {
  return loadEntries(provider).sort((a, b) => a.priority - b.priority).map(toMeta);
}

export function getUsableKeys(provider: ProviderId): { id: string; label: string; value: string; priority: number }[] {
  if (getRuntimeConfig().isCloud) {
    const envKeys = getEnvSecrets(provider);
    if (envKeys.length > 0) return toEnvEntries(envKeys, 0);
    if (!existsSync(getVaultPath())) return [];
  }
  const now = Date.now();
  const out: { id: string; label: string; value: string; priority: number }[] = [];
  for (const e of loadEntries(provider).sort((a, b) => a.priority - b.priority)) {
    if (!e.enabled || e.status === 'invalid') continue;
    if (e.status === 'cooldown' && typeof e.cooldownUntil === 'number' && e.cooldownUntil > now) continue;
    const value = decryptPayload(e.encrypted);
    if (value) out.push({ id: e.id, label: e.label, value, priority: e.priority });
  }
  return out.length > 0 ? out : toEnvEntries(getEnvSecrets(provider), 999);
}

export function getKeyValueById(provider: ProviderId, keyId: string): string | null {
  const found = loadEntries(provider).find((e) => e.id === keyId);
  return found ? decryptPayload(found.encrypted) : null;
}

export function addApiKey(provider: ProviderId, label: string, apiKey: string): ApiKeyMeta {
  const entries = loadEntries(provider);
  const trimmed = apiKey.trim();
  const entry: StoredKeyEntry = {
    id: `key-${Date.now()}-${randomBytes(3).toString('hex')}`,
    label: label.trim() || `Key #${entries.length + 1}`,
    encrypted: encryptPayload(trimmed),
    maskedKey: maskApiKey(trimmed),
    enabled: true,
    priority: entries.length,
    status: 'active',
    cooldownUntil: null,
    lastError: null,
    lastUsedAt: null,
  };
  entries.push(entry);
  saveEntries(provider, entries);
  return toMeta(entry);
}

export function updateApiKeyMeta(
  provider: ProviderId,
  keyId: string,
  patch: { label?: string; enabled?: boolean; priority?: number; status?: KeyStatus; cooldownUntil?: number | null; lastError?: string | null; lastUsedAt?: string | null },
): ApiKeyMeta[] {
  const entries = loadEntries(provider).map((e) => {
    if (e.id !== keyId) return e;
    return {
      ...e,
      label: typeof patch.label === 'string' && patch.label.trim() ? patch.label.trim() : e.label,
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : e.enabled,
      priority: typeof patch.priority === 'number' && Number.isFinite(patch.priority) ? patch.priority : e.priority,
      status: patch.status ?? e.status,
      cooldownUntil: patch.cooldownUntil !== undefined ? patch.cooldownUntil : e.cooldownUntil,
      lastError: patch.lastError !== undefined ? patch.lastError : e.lastError,
      lastUsedAt: patch.lastUsedAt !== undefined ? patch.lastUsedAt : e.lastUsedAt,
    };
  });
  saveEntries(provider, entries);
  return entries.sort((a, b) => a.priority - b.priority).map(toMeta);
}

export function deleteApiKey(provider: ProviderId, keyId: string): ApiKeyMeta[] {
  const next = loadEntries(provider).filter((e) => e.id !== keyId).map((e, idx) => ({ ...e, priority: idx }));
  saveEntries(provider, next);
  return next.map(toMeta);
}

export function markKeyCooldown(provider: ProviderId, keyId: string, seconds: number, reason: string): void {
  if (keyId === 'env' || keyId.startsWith('env-')) return;
  updateApiKeyMeta(provider, keyId, {
    status: 'cooldown',
    cooldownUntil: Date.now() + Math.max(5, seconds) * 1000,
    lastError: reason.slice(0, 140),
  });
}

export function markKeyInvalid(provider: ProviderId, keyId: string, reason: string): void {
  if (keyId === 'env' || keyId.startsWith('env-')) return;
  updateApiKeyMeta(provider, keyId, { status: 'invalid', cooldownUntil: null, lastError: reason.slice(0, 140) });
}

export function markKeyUsed(_provider: ProviderId, keyId: string): void {
  if (keyId === 'env' || keyId.startsWith('env-')) return;
  lastUsedAtCache.set(keyId, new Date().toISOString());
}

export function getSecret(provider: SecretProviderId): string | null {
  return getUsableKeys(provider)[0]?.value ?? null;
}

export function setSecret(provider: SecretProviderId, apiKey: string): void {
  const existing = loadEntries(provider);
  const trimmed = apiKey.trim();
  if (existing.length > 0) {
    existing[0] = { ...existing[0], encrypted: encryptPayload(trimmed), maskedKey: maskApiKey(trimmed), status: 'active', enabled: true, cooldownUntil: null, lastError: null };
    saveEntries(provider, existing);
  } else {
    addApiKey(provider, 'Default', trimmed);
  }
}

export function deleteSecret(provider: SecretProviderId): void {
  saveEntries(provider, []);
}

export function getSecretMeta(provider: SecretProviderId): { configured: boolean; source: 'vault' | 'env' | 'none'; last4?: string } {
  if (getRuntimeConfig().isCloud) {
    const envVal = getEnvSecrets(provider)[0] ?? '';
    if (envVal) return { configured: true, source: 'env', last4: envVal.length >= 4 ? envVal.slice(-4) : undefined };
    if (!existsSync(getVaultPath())) return { configured: false, source: 'none' };
  }
  const keys = loadEntries(provider);
  const firstActive = keys.find((k) => k.enabled) ?? keys[0];
  if (firstActive) {
    const val = decryptPayload(firstActive.encrypted);
    if (val) return { configured: true, source: 'vault', last4: val.length >= 4 ? val.slice(-4) : undefined };
  }
  const envVal = getEnvSecrets(provider)[0] ?? '';
  if (envVal) return { configured: true, source: 'env', last4: envVal.length >= 4 ? envVal.slice(-4) : undefined };
  return { configured: false, source: 'none' };
}

export function getVaultWriteDepth(): number {
  return vaultWriteDepth;
}

function connectorSecretKey(connectorId: string, keyName: string): string {
  return `${connectorId}::${keyName}`;
}

export function setConnectorSecret(connectorId: string, keyName: string, value: string): void {
  const vault = readVault();
  const map = { ...(vault.connectors ?? {}) };
  map[connectorSecretKey(connectorId, keyName)] = encryptPayload(value.trim());
  writeVault({ ...vault, connectors: map });
}

export function getConnectorSecret(connectorId: string, keyName: string): string | null {
  if (getRuntimeConfig().isCloud && !existsSync(getVaultPath())) return null;
  const vault = readVault();
  const payload = vault.connectors?.[connectorSecretKey(connectorId, keyName)];
  return payload ? decryptPayload(payload) : null;
}

export function listConnectorSecretNames(connectorId: string): string[] {
  if (getRuntimeConfig().isCloud && !existsSync(getVaultPath())) return [];
  const vault = readVault();
  const prefix = `${connectorId}::`;
  return Object.keys(vault.connectors ?? {}).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)).sort();
}

export function deleteConnectorSecrets(connectorId: string): void {
  const vault = readVault();
  const prefix = `${connectorId}::`;
  const map: Record<string, EncryptedPayload> = {};
  for (const [k, v] of Object.entries(vault.connectors ?? {})) {
    if (!k.startsWith(prefix)) map[k] = v;
  }
  writeVault({ ...vault, connectors: map });
}
