import { randomUUID } from 'node:crypto';
import type { DesktopControlAuthorization } from './desktopControlArbiterTypes.ts';

interface AuthorizationRecord {
  taskId: string;
  executionId: string;
  operationScope: string;
  scope: 'single' | 'task';
  expiresAt: number;
}

export interface ExpectedWindow {
  taskId: string;
  id: string | null;
  title: string;
  pid?: number | null;
  process?: string | null;
}

export class DesktopAuthorizationStore {
  private authorizations = new Map<string, AuthorizationRecord>();

  clear(): void {
    this.authorizations.clear();
  }

  revokeTask(taskId: string): void {
    for (const [id, record] of this.authorizations) {
      if (record.taskId === taskId) this.authorizations.delete(id);
    }
  }

  pruneExpired(now = Date.now()): void {
    for (const [id, record] of this.authorizations) {
      if (record.expiresAt <= now) this.authorizations.delete(id);
    }
  }

  authorize(taskId: string, executionId: string, operationScope: string, ttlMs = 30_000): DesktopControlAuthorization {
    this.pruneExpired();
    const consentId = randomUUID();
    this.authorizations.set(consentId, {
      taskId,
      executionId,
      operationScope,
      scope: 'single',
      expiresAt: Date.now() + ttlMs,
    });
    return { consentId, executionId, operationScope, scope: 'single' };
  }

  authorizeTask(taskId: string, executionId: string, ttlMs = 15 * 60_000): DesktopControlAuthorization {
    this.pruneExpired();
    this.revokeTask(taskId);
    const consentId = randomUUID();
    this.authorizations.set(consentId, {
      taskId,
      executionId,
      operationScope: '*',
      scope: 'task',
      expiresAt: Date.now() + ttlMs,
    });
    return { consentId, executionId, operationScope: '*', scope: 'task' };
  }

  getValidTaskAuthorization(taskId: string): DesktopControlAuthorization | null {
    this.pruneExpired();
    const now = Date.now();
    for (const [consentId, record] of this.authorizations) {
      if (record.scope === 'task' && record.taskId === taskId && record.expiresAt > now) {
        return { consentId, executionId: record.executionId, operationScope: '*', scope: 'task' };
      }
    }
    return null;
  }

  hasValidTaskAuthorization(taskId: string): boolean {
    return this.getValidTaskAuthorization(taskId) !== null;
  }

  consume(
    taskId: string,
    toolName: string,
    executionId: string | undefined,
    authorization?: DesktopControlAuthorization,
  ): void {
    if (!authorization) {
      throw new Error('GUI_PERMISSION_REQUIRED: explicit user permission is required before desktop input.');
    }
    const record = this.authorizations.get(authorization.consentId);
    if (!record || record.expiresAt <= Date.now()) {
      this.authorizations.delete(authorization.consentId);
      throw new Error('GUI_PERMISSION_INVALID: permission expired or does not match this task, run, and operation.');
    }
    if (record.scope === 'task') {
      if (record.taskId !== taskId || authorization.scope === 'single') {
        throw new Error('GUI_PERMISSION_INVALID: task permission does not match this task.');
      }
      return;
    }
    this.authorizations.delete(authorization.consentId);
    if (
      record.taskId !== taskId ||
      !executionId ||
      record.executionId !== executionId ||
      record.executionId !== authorization.executionId ||
      record.operationScope !== authorization.operationScope ||
      record.operationScope !== toolName
    ) {
      throw new Error('GUI_PERMISSION_INVALID: permission expired or does not match this task, run, and operation.');
    }
  }
}

const MULTI_WINDOW_PROCESS_RE = /\b(chrome|msedge|firefox|brave|code|explorer|electron)\b/i;

export function windowMatches(
  expected: ExpectedWindow,
  title: string,
  id?: string | null,
  pid?: number | null,
): boolean {
  if (expected.id && id) {
    if (expected.id === id) return true;
    const isMultiWindow = MULTI_WINDOW_PROCESS_RE.test(expected.title) || MULTI_WINDOW_PROCESS_RE.test(title);
    if (isMultiWindow) return false;
    // Allow same-process child dialogs (e.g. Save As) when PID matches on single-window apps.
    if (expected.pid && pid && expected.pid === pid) return true;
    return false;
  }
  if (expected.pid && pid && expected.pid === pid) return true;
  return expected.title === title.trim();
}
