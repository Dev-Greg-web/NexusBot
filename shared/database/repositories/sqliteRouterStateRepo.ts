import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { ProviderId } from '../../contracts/types.ts';
import type {
  CooldownRecord,
  FallbackHistoryRecord,
  IRouterStateRepository,
  RouterMode,
  RouterSettingsRecord,
} from './interfaces.ts';

const LEGACY_SETTINGS_PATH = resolve(process.cwd(), '.nexus-router-settings.json');
const MAX_HISTORY = 100;

const DEFAULT_SETTINGS: RouterSettingsRecord = {
  defaultMode: 'auto_fallback',
  maxAttempts: 4,
  cooldownSeconds: 60,
  requestTimeoutMs: 60000,
};

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function normalizeMode(raw: unknown, fallback: RouterMode): RouterMode {
  return raw === 'manual' || raw === 'auto_fallback' || raw === 'free_pool' ? raw : fallback;
}

interface SettingsRow {
  default_mode: string;
  max_attempts: number;
  cooldown_seconds: number;
  request_timeout_ms: number;
}

interface CooldownRow {
  model_key: string;
  until_ms: number;
  reason: string;
}

interface FallbackRow {
  id: string;
  timestamp: string;
  bot_id: string;
  bot_name: string;
  from_model: string;
  to_model: string;
  provider: string;
  reason: string;
  status: 'success' | 'failed';
}

export class SqliteRouterStateRepository implements IRouterStateRepository {
  private readonly db: DatabaseSync;
  private readonly legacySettingsPath: string;

  constructor(db: DatabaseSync, legacySettingsPath = LEGACY_SETTINGS_PATH) {
    this.db = db;
    this.legacySettingsPath = legacySettingsPath;
  }

  private seedLegacySettingsIfEmpty(): void {
    const existing = this.db.prepare('SELECT id FROM router_settings WHERE id = 1').get();
    if (existing) return;

    let initial: RouterSettingsRecord = { ...DEFAULT_SETTINGS };
    if (existsSync(this.legacySettingsPath)) {
      try {
        const raw = JSON.parse(readFileSync(this.legacySettingsPath, 'utf8')) as Partial<RouterSettingsRecord>;
        initial = {
          defaultMode: normalizeMode(raw.defaultMode, DEFAULT_SETTINGS.defaultMode),
          maxAttempts: clamp(Number(raw.maxAttempts) || DEFAULT_SETTINGS.maxAttempts, 1, 10),
          cooldownSeconds: clamp(Number(raw.cooldownSeconds) || DEFAULT_SETTINGS.cooldownSeconds, 5, 600),
          requestTimeoutMs: clamp(Number(raw.requestTimeoutMs) || DEFAULT_SETTINGS.requestTimeoutMs, 5000, 120000),
        };
      } catch {
        // Keep defaults if legacy JSON is malformed
      }
    }

    this.db
      .prepare(`
        INSERT OR IGNORE INTO router_settings
          (id, default_mode, max_attempts, cooldown_seconds, request_timeout_ms, updated_at)
        VALUES (1, ?, ?, ?, ?, ?)
      `)
      .run(
        initial.defaultMode,
        initial.maxAttempts,
        initial.cooldownSeconds,
        initial.requestTimeoutMs,
        new Date().toISOString(),
      );
  }

  getSettings(): RouterSettingsRecord {
    this.seedLegacySettingsIfEmpty();
    const row = this.db
      .prepare('SELECT default_mode, max_attempts, cooldown_seconds, request_timeout_ms FROM router_settings WHERE id = 1')
      .get() as unknown as SettingsRow | undefined;
    if (!row) return { ...DEFAULT_SETTINGS };
    return {
      defaultMode: normalizeMode(row.default_mode, DEFAULT_SETTINGS.defaultMode),
      maxAttempts: clamp(Number(row.max_attempts) || DEFAULT_SETTINGS.maxAttempts, 1, 10),
      cooldownSeconds: clamp(Number(row.cooldown_seconds) || DEFAULT_SETTINGS.cooldownSeconds, 5, 600),
      requestTimeoutMs: clamp(Number(row.request_timeout_ms) || DEFAULT_SETTINGS.requestTimeoutMs, 5000, 120000),
    };
  }

  updateSettings(patch: Partial<RouterSettingsRecord>): RouterSettingsRecord {
    const current = this.getSettings();
    const next: RouterSettingsRecord = {
      defaultMode: normalizeMode(patch.defaultMode, current.defaultMode),
      maxAttempts:
        typeof patch.maxAttempts === 'number'
          ? clamp(Math.round(patch.maxAttempts), 1, 10)
          : current.maxAttempts,
      cooldownSeconds:
        typeof patch.cooldownSeconds === 'number'
          ? clamp(Math.round(patch.cooldownSeconds), 5, 600)
          : current.cooldownSeconds,
      requestTimeoutMs:
        typeof patch.requestTimeoutMs === 'number'
          ? clamp(Math.round(patch.requestTimeoutMs), 5000, 120000)
          : current.requestTimeoutMs,
    };

    this.db
      .prepare(`
        INSERT INTO router_settings
          (id, default_mode, max_attempts, cooldown_seconds, request_timeout_ms, updated_at)
        VALUES (1, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          default_mode = excluded.default_mode,
          max_attempts = excluded.max_attempts,
          cooldown_seconds = excluded.cooldown_seconds,
          request_timeout_ms = excluded.request_timeout_ms,
          updated_at = excluded.updated_at
      `)
      .run(
        next.defaultMode,
        next.maxAttempts,
        next.cooldownSeconds,
        next.requestTimeoutMs,
        new Date().toISOString(),
      );
    return next;
  }

  isOnCooldown(key: string): boolean {
    const row = this.db
      .prepare('SELECT until_ms FROM router_cooldowns WHERE model_key = ?')
      .get(key) as { until_ms: number } | undefined;
    if (!row) return false;
    if (Date.now() >= Number(row.until_ms)) {
      this.db.prepare('DELETE FROM router_cooldowns WHERE model_key = ?').run(key);
      return false;
    }
    return true;
  }

  markCooldown(key: string, reason: string, cooldownSeconds: number): void {
    const now = Date.now();
    this.db
      .prepare(`
        INSERT INTO router_cooldowns (model_key, until_ms, reason, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(model_key) DO UPDATE SET
          until_ms = excluded.until_ms,
          reason = excluded.reason,
          updated_at = excluded.updated_at
      `)
      .run(key, now + cooldownSeconds * 1000, reason, new Date(now).toISOString());
  }

  getActiveCooldowns(): CooldownRecord[] {
    const now = Date.now();
    this.db.prepare('DELETE FROM router_cooldowns WHERE until_ms <= ?').run(now);
    const rows = this.db
      .prepare('SELECT model_key, until_ms, reason FROM router_cooldowns ORDER BY until_ms ASC')
      .all() as unknown as CooldownRow[];
    return rows.map((r) => ({ key: r.model_key, until: Number(r.until_ms), reason: r.reason }));
  }

  recordFallback(entry: Omit<FallbackHistoryRecord, 'id' | 'timestamp'>): void {
    const id = `fb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const timestamp = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO router_fallback_history
          (id, timestamp, bot_id, bot_name, from_model, to_model, provider, reason, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(id, timestamp, entry.botId, entry.botName, entry.fromModel, entry.toModel, entry.provider, entry.reason, entry.status);

    this.db
      .prepare(`
        DELETE FROM router_fallback_history
        WHERE id NOT IN (
          SELECT id FROM router_fallback_history ORDER BY timestamp DESC, rowid DESC LIMIT ?
        )
      `)
      .run(MAX_HISTORY);
  }

  getFallbackHistory(): FallbackHistoryRecord[] {
    const rows = this.db
      .prepare(
        'SELECT id, timestamp, bot_id, bot_name, from_model, to_model, provider, reason, status FROM router_fallback_history ORDER BY timestamp DESC, rowid DESC LIMIT ?',
      )
      .all(MAX_HISTORY) as unknown as FallbackRow[];
    return rows.map((r) => ({
      id: r.id,
      timestamp: r.timestamp,
      botId: r.bot_id,
      botName: r.bot_name,
      fromModel: r.from_model,
      toModel: r.to_model,
      provider: r.provider as ProviderId,
      reason: r.reason,
      status: r.status,
    }));
  }

  clearFallbackHistory(): void {
    this.db.prepare('DELETE FROM router_fallback_history').run();
  }
}


