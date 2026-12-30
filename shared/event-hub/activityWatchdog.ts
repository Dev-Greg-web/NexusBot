import { getDatabase } from '../database/db/connection.ts';
import { setActiveRunChecker, SqliteActivityRepository } from '../database/repositories/activityRepo.ts';
import { emitTaskEvent } from './eventHub.ts';

interface ActiveRunEntry {
  agentId: string;
  lastBeatMs: number;
  abort?: () => void;
}

// Must exceed STREAM_TIMEOUT_MS (120_000ms) so a legitimate slow provider call
// hits its own hard timeout before the watchdog forcefully aborts it.
const DEFAULT_STALE_MS = 135_000;
const DEFAULT_IDLE_RESET_MS = 3500;
const ACTIVE_STATES = new Set(['WORKING', 'THINKING', 'WAITING', 'NEEDS_APPROVAL']);
const MAX_TERMINAL_CACHE = 500;

const activeRuns = new Map<string, ActiveRunEntry>();
const terminalRunIds = new Map<string, 'COMPLETED' | 'FAILED'>();
const idleTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; generation: number }>();
const agentRunGeneration = new Map<string, number>();
let watchdogTimer: ReturnType<typeof setInterval> | null = null;

function nextGeneration(agentId: string): number {
  const next = (agentRunGeneration.get(agentId) ?? 0) + 1;
  agentRunGeneration.set(agentId, next);
  return next;
}

function clearIdleTimer(agentId: string): void {
  const existing = idleTimers.get(agentId);
  if (existing) {
    clearTimeout(existing.timer);
    idleTimers.delete(agentId);
  }
}

export function markRunTerminal(runId: string, state: 'COMPLETED' | 'FAILED'): void {
  if (!runId) return;
  terminalRunIds.set(runId, state);
  if (terminalRunIds.size > MAX_TERMINAL_CACHE) {
    const oldest = terminalRunIds.keys().next().value;
    if (oldest) terminalRunIds.delete(oldest);
  }
}

export function isRunTerminal(runId?: string): boolean {
  return Boolean(runId && terminalRunIds.has(runId));
}

export function registerActiveRun(runId: string, agentId: string, abort?: () => void): void {
  if (!runId || !agentId || agentId === 'unknown') return;
  clearIdleTimer(agentId);
  nextGeneration(agentId);
  activeRuns.set(runId, { agentId, lastBeatMs: Date.now(), abort });
}

export function touchActiveRun(runId: string): void {
  const entry = activeRuns.get(runId);
  if (entry) entry.lastBeatMs = Date.now();
}

export function unregisterActiveRun(runId: string): void {
  activeRuns.delete(runId);
}

export function hasActiveRunForAgent(agentId: string): boolean {
  for (const entry of activeRuns.values()) {
    if (entry.agentId === agentId) return true;
  }
  return false;
}

setActiveRunChecker(hasActiveRunForAgent);

export function scheduleIdleReset(agentId: string, delayMs = DEFAULT_IDLE_RESET_MS): void {
  if (!agentId || agentId === 'unknown') return;
  clearIdleTimer(agentId);
  const expectedGen = agentRunGeneration.get(agentId) ?? 0;
  const timer = setTimeout(() => {
    idleTimers.delete(agentId);
    if (hasActiveRunForAgent(agentId)) return;
    if ((agentRunGeneration.get(agentId) ?? 0) !== expectedGen) return;
    try {
      emitTaskEvent({ type: 'agent.idle', agentId, state: 'IDLE' });
    } catch {
      // Never throw from background timer
    }
  }, delayMs);
  if (typeof timer.unref === 'function') timer.unref();
  idleTimers.set(agentId, { timer, generation: expectedGen });
}

export function recoverStaleWorkingAgents(staleMs = 0): number {
  const repo = new SqliteActivityRepository(getDatabase());
  const { agents } = repo.getSnapshot();
  const now = Date.now();
  let resetCount = 0;
  for (const agent of agents) {
    if (!ACTIVE_STATES.has(agent.state)) continue;
    if (hasActiveRunForAgent(agent.agentId)) continue;
    if (staleMs > 0) {
      const updatedMs = Date.parse(agent.updatedAt);
      if (Number.isFinite(updatedMs) && now - updatedMs < staleMs) continue;
    }
    try {
      emitTaskEvent({ type: 'agent.idle', agentId: agent.agentId, state: 'IDLE' });
      resetCount += 1;
    } catch {
      // Ignore individual recovery errors
    }
  }
  return resetCount;
}

function runWatchdogSweep(staleMs: number): void {
  const now = Date.now();
  const staleEntries: Array<[string, ActiveRunEntry]> = [];
  for (const [runId, entry] of activeRuns.entries()) {
    if (now - entry.lastBeatMs > staleMs) staleEntries.push([runId, entry]);
  }
  for (const [runId, entry] of staleEntries) {
    activeRuns.delete(runId);
    try {
      entry.abort?.();
    } catch {
      // Ignore abort errors
    }
    if (!isRunTerminal(runId)) {
      try {
        emitTaskEvent({ type: 'agent.failed', agentId: entry.agentId, runId, state: 'FAILED' });
        scheduleIdleReset(entry.agentId);
      } catch {
        // Ignore event emission errors
      }
    }
  }
  recoverStaleWorkingAgents(staleMs);
}

export function startActivityWatchdog(intervalMs = 15_000, staleMs = DEFAULT_STALE_MS): void {
  if (watchdogTimer) return;
  watchdogTimer = setInterval(() => runWatchdogSweep(staleMs), intervalMs);
  if (typeof watchdogTimer.unref === 'function') watchdogTimer.unref();
}

export function stopActivityWatchdog(): void {
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }
  for (const entry of idleTimers.values()) clearTimeout(entry.timer);
  idleTimers.clear();
}

