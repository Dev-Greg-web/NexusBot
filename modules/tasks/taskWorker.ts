import { getDatabase } from '../../shared/database/db/connection.ts';
import { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import { releaseTaskDesktop, taskRequiresDesktopResource, tryAcquireTaskDesktop } from './taskDesktopGate.ts';
import { runSingleTask, type ActiveTaskHandle } from './taskWorkerExecution.ts';

const WORKER_ID = `worker-${process.pid}`;
const DEFAULT_POLL_MS = 1500;
const DEFAULT_LEASE_MS = 60_000;
const DEFAULT_HEARTBEAT_MS = 20_000;
const DEFAULT_MAX_CONCURRENT_TASKS = Math.max(1, Number(process.env.NEXUS_MAX_CONCURRENT_TASKS ?? 3));
const DEFAULT_MAX_PER_AGENT = Math.max(1, Number(process.env.NEXUS_MAX_PER_AGENT_TASKS ?? 1));

const activeTasks = new Map<string, ActiveTaskHandle>();
let timer: ReturnType<typeof setInterval> | null = null;
let stopped = true;
let configuredLeaseMs = DEFAULT_LEASE_MS;
let configuredHeartbeatMs = DEFAULT_HEARTBEAT_MS;
let configuredMaxConcurrent = DEFAULT_MAX_CONCURRENT_TASKS;
let configuredMaxPerAgent = DEFAULT_MAX_PER_AGENT;

export function cancelRunningTask(taskId: string): boolean {
  const handle = activeTasks.get(taskId);
  if (!handle) return false;
  handle.controller.abort();
  return true;
}

export function getActiveTaskIds(): string[] { return [...activeTasks.keys()]; }
function getBusyAgentIds(): string[] {
  const counts = new Map<string, number>();
  for (const handle of activeTasks.values()) {
    counts.set(handle.agentId, (counts.get(handle.agentId) ?? 0) + 1);
  }
  const busy: string[] = [];
  for (const [agentId, count] of counts) {
    if (count >= configuredMaxPerAgent) busy.push(agentId);
  }
  return busy;
}

async function tickWorker(): Promise<void> {
  if (stopped) return;
  const db = getDatabase();
  const taskRepo = new SqliteTaskRepository(db);
  const recovered = taskRepo.recoverExpiredLeases();
  if (recovered > 0) emitTaskEvent({ type: 'task.recovered', count: recovered });

  let deferred = 0;
  while (!stopped && activeTasks.size < configuredMaxConcurrent) {
    const busyAgents = getBusyAgentIds();
    const leased = taskRepo.leaseNext(WORKER_ID, configuredLeaseMs, Date.now(), busyAgents);
    if (!leased) break;
    const needsDesktop = taskRequiresDesktopResource(db, leased.task);
    if (needsDesktop && !tryAcquireTaskDesktop(leased.task.id)) {
      taskRepo.deferLeasedTask(leased.task.id, leased.run.id, WORKER_ID, 1500);
      deferred += 1;
      if (deferred > 10) break;
      continue;
    }
    void runSingleTask(leased.task, leased.run, { activeTasks, workerId: WORKER_ID, leaseMs: configuredLeaseMs, heartbeatMs: configuredHeartbeatMs })
      .finally(() => {
        if (needsDesktop) releaseTaskDesktop(leased.task.id);
      });
  }
}

export function startTaskWorker(
  pollMsOrOpts: number | { pollMs?: number; leaseMs?: number; heartbeatMs?: number; maxConcurrentTasks?: number; maxPerAgentConcurrency?: number } = DEFAULT_POLL_MS,
): void {
  if (!stopped) return;
  const opts = typeof pollMsOrOpts === 'number' ? { pollMs: pollMsOrOpts } : pollMsOrOpts;
  configuredLeaseMs = opts.leaseMs ?? DEFAULT_LEASE_MS;
  configuredHeartbeatMs = opts.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  configuredMaxConcurrent = Math.max(1, opts.maxConcurrentTasks ?? DEFAULT_MAX_CONCURRENT_TASKS);
  configuredMaxPerAgent = Math.max(1, opts.maxPerAgentConcurrency ?? DEFAULT_MAX_PER_AGENT);
  const pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
  stopped = false;
  void tickWorker();
  timer = setInterval(() => {
    void tickWorker();
  }, pollMs);
}

export function stopTaskWorker(): void {
  stopped = true;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  for (const handle of activeTasks.values()) {
    handle.controller.abort();
  }
}

export function isTaskWorkerRunning(): boolean {
  return !stopped && timer !== null;
}


