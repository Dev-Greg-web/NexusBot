import { getDatabase } from '../../shared/database/db/connection.ts';
import type {
  CooldownRecord,
  FallbackHistoryRecord,
  RouterMode,
  RouterSettingsRecord,
} from '../../shared/database/repositories/interfaces.ts';
import { SqliteRouterStateRepository } from '../../shared/database/repositories/sqliteRouterStateRepo.ts';

export type { RouterMode };
export type RouterSettings = RouterSettingsRecord;
export type FallbackHistoryEntry = FallbackHistoryRecord;

function repo(): SqliteRouterStateRepository {
  return new SqliteRouterStateRepository(getDatabase());
}

export function getRouterSettings(): RouterSettings {
  return repo().getSettings();
}

export function updateRouterSettings(patch: Partial<RouterSettings>): RouterSettings {
  return repo().updateSettings(patch);
}

export function isOnCooldown(key: string): boolean {
  return repo().isOnCooldown(key);
}

export function markCooldown(key: string, reason: string, cooldownSeconds: number): void {
  repo().markCooldown(key, reason, cooldownSeconds);
}

export function getActiveCooldowns(): CooldownRecord[] {
  return repo().getActiveCooldowns();
}

export function recordFallback(entry: Omit<FallbackHistoryEntry, 'id' | 'timestamp'>): void {
  repo().recordFallback(entry);
}

export function getFallbackHistory(): FallbackHistoryEntry[] {
  return repo().getFallbackHistory();
}

export function clearFallbackHistory(): void {
  repo().clearFallbackHistory();
}
