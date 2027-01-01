import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';

export interface AgyQuotaSettings {
  enabled: boolean;
  prioritizeAgyBeforeApi: boolean;
  preferredModel: string;
  maxRequestsPerHour: number;
  maxRequestsPerDay: number;
  cooldownMinutesOnLimit: number;
}

export interface AgyQuotaUsage {
  hourKey: string;
  hourCount: number;
  dayKey: string;
  dayCount: number;
}

export interface AgyQuotaStatus {
  settings: AgyQuotaSettings;
  usage: AgyQuotaUsage;
  cooldownUntil: number | null;
  lastError: string | null;
  blockedReason: string | null;
  cloudMode: boolean;
}

export type AgyAvailabilityResult =
  | { allowed: true }
  | {
      allowed: false;
      code: 'unavailable_in_cloud' | 'disabled' | 'cooldown' | 'hourly_limit' | 'daily_limit';
      reason: string;
    };

interface AgyQuotaStoreFile {
  settings: AgyQuotaSettings;
  usage: AgyQuotaUsage;
  cooldownUntil: number | null;
  lastError: string | null;
}

export const DEFAULT_AGY_QUOTA_SETTINGS: AgyQuotaSettings = {
  enabled: true,
  prioritizeAgyBeforeApi: false,
  preferredModel: 'gemini-4-hydrogen',
  maxRequestsPerHour: 30,
  maxRequestsPerDay: 150,
  cooldownMinutesOnLimit: 30,
};

let customStorePath: string | null = null;

function resolveStorePath(): string {
  if (customStorePath) return customStorePath;
  const baseDir = process.env.NEXUS_DATA_DIR?.trim() || path.resolve(process.cwd(), 'data');
  return path.join(baseDir, 'agy-quota-settings.json');
}

function getHourKey(nowMs: number): string {
  const d = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}`;
}

function getDayKey(nowMs: number): string {
  const d = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function normalizeNonNegInt(value: unknown, fallback: number, max = 100_000): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(max, Math.floor(n)));
}

function normalizeSettings(raw: Partial<AgyQuotaSettings> | undefined): AgyQuotaSettings {
  const preferred = typeof raw?.preferredModel === 'string' && raw.preferredModel.trim()
    ? raw.preferredModel.trim().slice(0, 80)
    : DEFAULT_AGY_QUOTA_SETTINGS.preferredModel;
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULT_AGY_QUOTA_SETTINGS.enabled,
    prioritizeAgyBeforeApi:
      typeof raw?.prioritizeAgyBeforeApi === 'boolean'
        ? raw.prioritizeAgyBeforeApi
        : DEFAULT_AGY_QUOTA_SETTINGS.prioritizeAgyBeforeApi,
    preferredModel: preferred,
    maxRequestsPerHour: normalizeNonNegInt(raw?.maxRequestsPerHour, DEFAULT_AGY_QUOTA_SETTINGS.maxRequestsPerHour),
    maxRequestsPerDay: normalizeNonNegInt(raw?.maxRequestsPerDay, DEFAULT_AGY_QUOTA_SETTINGS.maxRequestsPerDay),
    cooldownMinutesOnLimit: Math.max(
      1,
      normalizeNonNegInt(raw?.cooldownMinutesOnLimit, DEFAULT_AGY_QUOTA_SETTINGS.cooldownMinutesOnLimit, 24 * 60),
    ),
  };
}

function emptyStore(nowMs: number): AgyQuotaStoreFile {
  return {
    settings: { ...DEFAULT_AGY_QUOTA_SETTINGS },
    usage: { hourKey: getHourKey(nowMs), hourCount: 0, dayKey: getDayKey(nowMs), dayCount: 0 },
    cooldownUntil: null,
    lastError: null,
  };
}

function rollUsage(store: AgyQuotaStoreFile, nowMs: number): AgyQuotaStoreFile {
  const hourKey = getHourKey(nowMs);
  const dayKey = getDayKey(nowMs);
  const usage: AgyQuotaUsage = {
    hourKey,
    hourCount: store.usage.hourKey === hourKey ? store.usage.hourCount : 0,
    dayKey,
    dayCount: store.usage.dayKey === dayKey ? store.usage.dayCount : 0,
  };
  const activeCooldown = typeof store.cooldownUntil === 'number' && store.cooldownUntil > nowMs
    ? store.cooldownUntil
    : null;
  return {
    settings: store.settings,
    usage,
    cooldownUntil: activeCooldown,
    lastError: activeCooldown ? store.lastError : null,
  };
}

function readStore(nowMs = Date.now()): AgyQuotaStoreFile {
  const filePath = resolveStorePath();
  if (!existsSync(filePath)) return emptyStore(nowMs);
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<AgyQuotaStoreFile>;
    const raw: AgyQuotaStoreFile = {
      settings: normalizeSettings(parsed.settings),
      usage: {
        hourKey: typeof parsed.usage?.hourKey === 'string' ? parsed.usage.hourKey : '',
        hourCount: normalizeNonNegInt(parsed.usage?.hourCount, 0, 1_000_000),
        dayKey: typeof parsed.usage?.dayKey === 'string' ? parsed.usage.dayKey : '',
        dayCount: normalizeNonNegInt(parsed.usage?.dayCount, 0, 1_000_000),
      },
      cooldownUntil: typeof parsed.cooldownUntil === 'number' ? parsed.cooldownUntil : null,
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
    };
    return rollUsage(raw, nowMs);
  } catch {
    return emptyStore(nowMs);
  }
}

function writeStore(store: AgyQuotaStoreFile): void {
  const filePath = resolveStorePath();
  const dir = path.dirname(filePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  renameSync(tmpPath, filePath);
}

export function isAgyQuotaError(message: string, status?: number): boolean {
  if (status === 402 || status === 403 || status === 413 || status === 429) return true;
  return /\b(?:402|403|413|429)\b|quota|rate.?limit|daily limit|resource_exhausted|too many requests|limit exceeded|try again later|currently not signed in|not signed in|unauthorized/i.test(message);
}

export function getAgyQuotaSettings(nowMs = Date.now()): AgyQuotaSettings {
  return readStore(nowMs).settings;
}

export function checkAgyAvailability(nowMs = Date.now()): AgyAvailabilityResult {
  if (getRuntimeConfig().isCloud) {
    return {
      allowed: false,
      code: 'unavailable_in_cloud',
      reason: 'unavailable_in_cloud: AntiGravity CLI (agy) is disabled in cloud mode.',
    };
  }
  const store = readStore(nowMs);
  if (!store.settings.enabled) {
    return { allowed: false, code: 'disabled', reason: 'AntiGravity CLI (agy) is disabled in settings.' };
  }
  if (store.cooldownUntil && store.cooldownUntil > nowMs) {
    const mins = Math.max(1, Math.ceil((store.cooldownUntil - nowMs) / 60_000));
    return {
      allowed: false,
      code: 'cooldown',
      reason: `AntiGravity CLI (agy) is on cooldown (~${mins} min left).`,
    };
  }
  if (store.settings.maxRequestsPerHour > 0 && store.usage.hourCount >= store.settings.maxRequestsPerHour) {
    return {
      allowed: false,
      code: 'hourly_limit',
      reason: `AntiGravity CLI (agy) reached hourly limit (${store.usage.hourCount}/${store.settings.maxRequestsPerHour}).`,
    };
  }
  if (store.settings.maxRequestsPerDay > 0 && store.usage.dayCount >= store.settings.maxRequestsPerDay) {
    return {
      allowed: false,
      code: 'daily_limit',
      reason: `AntiGravity CLI (agy) reached daily limit (${store.usage.dayCount}/${store.settings.maxRequestsPerDay}).`,
    };
  }
  return { allowed: true };
}

export function getAgyQuotaStatus(nowMs = Date.now()): AgyQuotaStatus {
  const store = readStore(nowMs);
  const avail = checkAgyAvailability(nowMs);
  return {
    settings: store.settings,
    usage: store.usage,
    cooldownUntil: store.cooldownUntil,
    lastError: store.lastError,
    blockedReason: avail.allowed ? null : avail.reason,
    cloudMode: getRuntimeConfig().isCloud,
  };
}

export function updateAgyQuotaSettings(patch: Partial<AgyQuotaSettings>, nowMs = Date.now()): AgyQuotaStatus {
  const store = readStore(nowMs);
  store.settings = normalizeSettings({ ...store.settings, ...patch });
  writeStore(store);
  return getAgyQuotaStatus(nowMs);
}

export function recordAgyRequest(nowMs = Date.now()): AgyQuotaStatus {
  const store = readStore(nowMs);
  store.usage.hourCount += 1;
  store.usage.dayCount += 1;
  writeStore(store);
  return getAgyQuotaStatus(nowMs);
}

export function markAgyLimitCooldown(reason: string, nowMs = Date.now()): AgyQuotaStatus {
  const store = readStore(nowMs);
  const mins = Math.max(1, store.settings.cooldownMinutesOnLimit);
  store.cooldownUntil = nowMs + mins * 60_000;
  store.lastError = reason.slice(0, 200);
  writeStore(store);
  return getAgyQuotaStatus(nowMs);
}

export function clearAgyCooldown(nowMs = Date.now()): AgyQuotaStatus {
  const store = readStore(nowMs);
  store.cooldownUntil = null;
  store.lastError = null;
  writeStore(store);
  return getAgyQuotaStatus(nowMs);
}

export function _setAgyQuotaStorePathForTest(filePath: string | null): void {
  customStorePath = filePath;
}

export async function runWithAgyQuota<T>(fn: () => Promise<T>, nowMs = Date.now()): Promise<T> {
  const check = checkAgyAvailability(nowMs);
  if (!check.allowed) {
    const err = new Error(check.reason) as Error & { status?: number; retryable?: boolean };
    err.status = check.code === 'unavailable_in_cloud' ? 503 : 429;
    err.retryable = check.code !== 'unavailable_in_cloud';
    throw err;
  }
  recordAgyRequest(nowMs);
  try {
    return await fn();
  } catch (err) {
    const status = (err as { status?: number } | null | undefined)?.status;
    const msg = err instanceof Error ? err.message : String(err);
    if (isAgyQuotaError(msg, status)) {
      markAgyLimitCooldown(msg, nowMs);
    }
    throw err;
  }
}
