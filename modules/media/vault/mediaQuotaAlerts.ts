import type { DatabaseSync } from 'node:sqlite';
import { emitTaskEvent } from '../../../shared/event-hub/eventHub.ts';
import { computeQuotaThreshold, MediaVaultRepository } from './mediaVaultRepo.ts';
import { StorageQuotaExceededError, type StorageQuotaSnapshot } from './mediaVaultTypes.ts';

export const DEFAULT_MEDIA_QUOTA_BYTES = 1024 * 1024 * 1024; // 1 GB

export function getConfiguredMediaQuotaBytes(): number {
  const raw = Number(process.env.NEXUS_MEDIA_QUOTA_BYTES);
  return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : DEFAULT_MEDIA_QUOTA_BYTES;
}

function createDailyNotification(
  db: DatabaseSync,
  level: 'warn' | 'critical',
  dedupeKey: string,
  title: string,
  body: string,
): Record<string, unknown> | null {
  const now = new Date().toISOString();
  const id = `notif-quota-${Date.now()}`;
  try {
    db.prepare(`
      INSERT INTO notifications (id, type, severity, title, body, dedupe_key, read, created_at)
      SELECT ?, 'storage_quota', ?, ?, ?, ?, 0, ?
      WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE dedupe_key = ?)
    `).run(id, level === 'critical' ? 'warning' : 'info', title, body, dedupeKey, now, dedupeKey);
  } catch {
    return null;
  }
  return {
    id,
    type: 'system',
    title,
    message: body,
    severity: level === 'critical' ? 'warning' : 'info',
    read: false,
    createdAt: now,
  };
}

export function checkQuotaBeforeWrite(
  db: DatabaseSync,
  incomingBytes: number,
  quotaBytes = getConfiguredMediaQuotaBytes(),
): StorageQuotaSnapshot {
  const repo = new MediaVaultRepository(db);
  const current = repo.getQuotaSnapshot(quotaBytes);
  const projectedBytes = current.usedBytes + Math.max(0, Math.round(incomingBytes));
  const projectedPercent = Math.min(100, Number(((projectedBytes / Math.max(1, quotaBytes)) * 100).toFixed(2)));
  const threshold = computeQuotaThreshold(projectedPercent);
  const snapshot: StorageQuotaSnapshot = {
    ...current,
    usedPercent: Math.max(current.usedPercent, projectedPercent),
    threshold,
  };

  const dayKey = new Date().toISOString().slice(0, 10);
  if (threshold === 'blocked_98') {
    const notification = createDailyNotification(
      db,
      'critical',
      `media-quota-98-${dayKey}`,
      'Media Vault is full (98%+)',
      `Storage limit reached (${projectedPercent}%). Delete unused files to save new assets.`,
    );
    if (notification) emitTaskEvent({ type: 'notification.created', notification: notification as never });
    throw new StorageQuotaExceededError(
      `Storage quota exceeded (${projectedPercent}%). Free up space in Media Vault before saving new files.`,
      snapshot,
    );
  }

  if (threshold === 'critical_90') {
    const notification = createDailyNotification(
      db,
      'critical',
      `media-quota-90-${dayKey}`,
      'Media Vault almost full (90%+)',
      `Storage usage is at ${projectedPercent}%. Open Cleanup to free space.`,
    );
    if (notification) emitTaskEvent({ type: 'notification.created', notification: notification as never });
  } else if (threshold === 'warn_75') {
    createDailyNotification(
      db,
      'warn',
      `media-quota-75-${dayKey}`,
      'Media Vault usage at 75%+',
      `Storage usage reached ${projectedPercent}%. Consider reviewing large or unused assets.`,
    );
  }

  return snapshot;
}
