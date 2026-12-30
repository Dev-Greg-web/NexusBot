import type { DatabaseSync } from 'node:sqlite';
import { getDefaultApprovedDirs } from '../../modules/computer-use/localFileService.ts';

interface QueueEntry {
  epoch: number;
  externalSignal?: AbortSignal;
  run: (ctx: { epoch: number; signal: AbortSignal }) => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}

type KillHook = (reason: string) => void;

export interface EmergencyStopState {
  stopped: boolean;
  reason: string | null;
  stoppedAt: string | null;
  epoch: number;
  queuedCount: number;
}

export class EmergencyStopError extends Error {
  readonly code = 'EMERGENCY_STOP_ACTIVE';
  constructor(message = 'Emergency Stop is active. All Computer Use actions are blocked.') {
    super(message);
    this.name = 'EmergencyStopError';
  }
}

class ComputerUseKillSwitch {
  private stopped = false;
  private reason: string | null = null;
  private stoppedAt: string | null = null;
  private epoch = 0;
  private abortController = new AbortController();
  private dbGetter: (() => DatabaseSync) | null = null;
  private killHooks = new Set<KillHook>();
  private queue: QueueEntry[] = [];
  private draining = false;

  /**
   * Bind the authoritative SQLite database getter so every check can
   * verify persisted state and fail closed if unreadable.
   */
  bindDatabase(getter: () => DatabaseSync): void {
    this.dbGetter = getter;
  }

  registerKillHook(hook: KillHook): () => void {
    this.killHooks.add(hook);
    return () => {
      this.killHooks.delete(hook);
    };
  }

  private ensureSettingsRow(db: DatabaseSync): void {
    const existing = db.prepare('SELECT id FROM computer_use_settings WHERE id = 1').get();
    if (!existing) {
      db.prepare(
        `INSERT OR IGNORE INTO computer_use_settings
          (id, mode, approved_dirs_json, sensitive_approval_required, emergency_hotkey,
           allow_all_user_dirs, agent_auth_scope, terminal_enabled, emergency_stopped, updated_at)
         VALUES (1, 'ask_before_action', ?, 1, 'Ctrl+Shift+F12', 0, 'selected', 1, 0, ?)`,
      ).run(JSON.stringify(getDefaultApprovedDirs()), new Date().toISOString());
    }
  }

  /**
   * Synchronize in-memory state from the persisted SQLite row on startup.
   * Fails closed if the DB cannot be read while a DB getter is bound.
   */
  syncFromDb(): void {
    if (!this.dbGetter || this.stopped) return;
    try {
      const db = this.dbGetter();
      const row = db
        .prepare(
          'SELECT emergency_stopped, emergency_reason, emergency_stopped_at FROM computer_use_settings WHERE id = 1',
        )
        .get() as
        | {
            emergency_stopped?: number;
            emergency_reason?: string | null;
            emergency_stopped_at?: string | null;
          }
        | undefined;

      if (!row) {
        // No row yet means clean initial database (not stopped)
        return;
      }

      if (row.emergency_stopped === 1) {
        this.stopped = true;
        this.reason = row.emergency_reason ?? 'Persisted Emergency Stop from previous session';
        this.stoppedAt = row.emergency_stopped_at ?? new Date().toISOString();
        if (!this.abortController.signal.aborted) {
          this.abortController.abort(new EmergencyStopError(this.reason));
        }
      } else {
        this.stopped = false;
        this.reason = null;
        this.stoppedAt = null;
        if (this.abortController.signal.aborted) {
          this.abortController = new AbortController();
        }
      }
    } catch {
      // FAIL CLOSED: unreadable state locks Computer Use
      this.stopped = true;
      this.reason = 'Fail-closed: unable to read Emergency Stop state from database.';
      this.stoppedAt = new Date().toISOString();
      if (!this.abortController.signal.aborted) {
        this.abortController.abort(new EmergencyStopError(this.reason));
      }
    }
  }

  /**
   * Authoritative fail-closed check. Checks both in-memory flag and
   * persisted SQLite state (when bound).
   */
  isStopped(): boolean {
    if (this.stopped) return true;
    if (!this.dbGetter) return false;
    try {
      const db = this.dbGetter();
      const row = db
        .prepare('SELECT emergency_stopped, emergency_reason, emergency_stopped_at FROM computer_use_settings WHERE id = 1')
        .get() as
        | {
            emergency_stopped?: number;
            emergency_reason?: string | null;
            emergency_stopped_at?: string | null;
          }
        | undefined;
      if (row && row.emergency_stopped === 1) {
        this.stopped = true;
        this.reason = row.emergency_reason ?? 'Emergency Stop active';
        this.stoppedAt = row.emergency_stopped_at ?? new Date().toISOString();
        if (!this.abortController.signal.aborted) {
          this.abortController.abort(new EmergencyStopError(this.reason));
        }
        return true;
      }
      return false;
    } catch {
      // FAIL CLOSED if database cannot be queried
      return true;
    }
  }

  getEpoch(): number {
    return this.epoch;
  }

  getSignal(): AbortSignal {
    return this.abortController.signal;
  }

  combineSignal(external?: AbortSignal): AbortSignal {
    if (!external) return this.abortController.signal;
    return AbortSignal.any([external, this.abortController.signal]);
  }

  getState(): EmergencyStopState {
    const stopped = this.isStopped();
    return {
      stopped,
      reason: stopped ? this.reason : null,
      stoppedAt: stopped ? this.stoppedAt : null,
      epoch: this.epoch,
      queuedCount: this.queue.length,
    };
  }

  /**
   * Synchronous atomic execution gate. Must be called immediately before
   * dispatching any actual desk-mcp, filesystem, or shell action.
   */
  assertAuthorized(expectedEpoch?: number): void {
    if (this.isStopped()) {
      throw new EmergencyStopError(
        this.reason
          ? `Emergency Stop is active (${this.reason}). Release Emergency Stop before executing any computer actions.`
          : 'Emergency Stop is active. Release Emergency Stop before executing any computer actions.',
      );
    }
    if (expectedEpoch !== undefined && this.epoch !== expectedEpoch) {
      throw new EmergencyStopError(
        'Execution authorization invalidated by a state change or Emergency Stop.',
      );
    }
  }

  /**
   * Activate the global backend kill switch:
   * 1. Synchronously set stopped=true and advance epoch.
   * 2. Persist lock to SQLite so restarts stay safely locked.
   * 3. Abort active AbortController (kills in-flight HTTP/LLM/shell/MCP calls).
   * 4. Drain & reject every queued action immediately.
   * 5. Invoke all registered kill hooks (e.g. kill desk-mcp child process).
   */
  activate(reason = 'Emergency Stop activated'): EmergencyStopState {
    const now = new Date().toISOString();
    this.stopped = true;
    this.reason = reason;
    this.stoppedAt = now;
    this.epoch += 1;

    // Persist immediately (best effort if DB unbound; fail-closed in-memory flag stays true regardless)
    if (this.dbGetter) {
      try {
        const db = this.dbGetter();
        this.ensureSettingsRow(db);
        db.prepare(
          `UPDATE computer_use_settings
           SET emergency_stopped = 1, emergency_reason = ?, emergency_stopped_at = ?, updated_at = ?
           WHERE id = 1`,
        ).run(reason, now, now);
      } catch {
        // In-memory lock remains engaged even if DB write fails
      }
    }

    // Abort all combined signals immediately
    if (!this.abortController.signal.aborted) {
      this.abortController.abort(new EmergencyStopError(reason));
    }

    // Reject and drain all queued actions
    const drained = this.queue.splice(0, this.queue.length);
    const err = new EmergencyStopError(`Emergency Stop activated (${reason}); queued action cancelled.`);
    for (const entry of drained) {
      entry.reject(err);
    }

    // Invoke registered kill hooks (e.g. hard-kill desk-mcp child process, reject approvals)
    for (const hook of this.killHooks) {
      try {
        hook(reason);
      } catch {
        // Never let a hook failure prevent other hooks from firing
      }
    }

    return this.getState();
  }

  /**
   * Explicitly release Emergency Stop (user action only).
   * Never restarts previously cancelled tasks or queued actions.
   */
  release(): EmergencyStopState {
    const now = new Date().toISOString();
    if (this.dbGetter) {
      const db = this.dbGetter();
      this.ensureSettingsRow(db);
      db.prepare(
        `UPDATE computer_use_settings
         SET emergency_stopped = 0, emergency_reason = NULL, emergency_stopped_at = NULL, updated_at = ?
         WHERE id = 1`,
      ).run(now);
    }
    this.epoch += 1;
    this.abortController = new AbortController();
    this.stopped = false;
    this.reason = null;
    this.stoppedAt = null;
    return this.getState();
  }

  /**
   * Serialize desktop actions through a single FIFO queue guarded by the kill switch epoch.
   * Actions queued before STOP are cancelled immediately and never dispatched.
   */
  enqueueAction<T>(
    run: (ctx: { epoch: number; signal: AbortSignal }) => Promise<T>,
    externalSignal?: AbortSignal,
  ): Promise<T> {
    if (this.isStopped()) {
      return Promise.reject(
        new EmergencyStopError(
          this.reason
            ? `Emergency Stop is active (${this.reason}). Action blocked.`
            : 'Emergency Stop is active. Action blocked.',
        ),
      );
    }
    if (externalSignal?.aborted) {
      return Promise.reject(new Error('Action cancelled before queueing.'));
    }

    const entryEpoch = this.epoch;
    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        epoch: entryEpoch,
        externalSignal,
        run: run as (ctx: { epoch: number; signal: AbortSignal }) => Promise<unknown>,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      void this.drainQueue();
    });
  }

  private async drainQueue(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length > 0) {
        const entry = this.queue.shift()!;
        try {
          this.assertAuthorized(entry.epoch);
          if (entry.externalSignal?.aborted) {
            throw new Error('Action cancelled while queued.');
          }
          const combined = this.combineSignal(entry.externalSignal);
          const result = await entry.run({ epoch: entry.epoch, signal: combined });
          entry.resolve(result);
        } catch (err) {
          entry.reject(err);
        }
      }
    } finally {
      this.draining = false;
    }
  }
}

export const killSwitch = new ComputerUseKillSwitch();
