import { isCloudPostgresActive } from '../../shared/database/cloud/cloudDatabase.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { SqliteProactiveRepository } from '../../shared/database/repositories/sqliteProactiveRepo.ts';
import { buildScheduleDedupeKey, getNextRunAt } from './cron.ts';
import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import { ingestAndEvaluateEvent } from '../proactive/proactiveEngine.ts';
import { bindPersistentMissionKillSwitch, tickPersistentMissions } from '../missions/persistentMissionRunner.ts';
import { runProactiveBriefingTick } from '../proactive/proactiveBriefingEngine.ts';
import { startTelegramPolling, stopTelegramPolling } from '../integrations/telegram/telegramBridge.ts';

const DEFAULT_TICK_MS = 15_000;
const BRIEFING_INTERVAL_MS = 30 * 60_000;

let timer: ReturnType<typeof setInterval> | null = null;
let ticking = false;
let persistentTickInFlight = false;
let briefingTickInFlight = false;
let lastBriefingTickMs = 0;
let stopped = true;

function maybeRunBriefingTick(now: Date): void {
  const ms = now.getTime();
  if (briefingTickInFlight || ms - lastBriefingTickMs < BRIEFING_INTERVAL_MS) return;
  lastBriefingTickMs = ms;
  briefingTickInFlight = true;
  void runProactiveBriefingTick({ now })
    .catch((err) => {
      console.error('[nexus-scheduler] Briefing tick error:', err instanceof Error ? err.message : String(err));
    })
    .finally(() => {
      briefingTickInFlight = false;
    });
}

export interface ScheduleTickResult {
  checked: number;
  fired: number;
  errors: { scheduleId: string; error: string }[];
}

export function tickScheduler(now: Date = new Date()): ScheduleTickResult {
  if (isCloudPostgresActive()) {
    if (!persistentTickInFlight) {
      persistentTickInFlight = true;
      void tickPersistentMissions(now)
        .catch((err) => {
          console.error('[nexus-scheduler] Cloud persistent missions tick error:', err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          persistentTickInFlight = false;
        });
    }
    maybeRunBriefingTick(now);
    return { checked: 0, fired: 0, errors: [] };
  }
  const db = getDatabase();
  const repo = new SqliteProactiveRepository(db);
  const nowIso = now.toISOString();
  const due = repo.listDueSchedules(nowIso);

  let fired = 0;
  const errors: { scheduleId: string; error: string }[] = [];

  for (const schedule of due) {
    try {
      const trigger = repo.getTrigger(schedule.triggerId);
      if (!trigger || !trigger.enabled) {
        const nextRunAt = getNextRunAt(schedule.cronExpr, now, schedule.timezone).toISOString();
        repo.updateSchedule(schedule.id, { nextRunAt });
        continue;
      }

      const slotDate = new Date(schedule.nextRunAt);
      const dedupeKey = buildScheduleDedupeKey(schedule.id, Number.isNaN(slotDate.getTime()) ? now : slotDate);
      const nextRunAt = getNextRunAt(schedule.cronExpr, now, schedule.timezone).toISOString();

      // Advance schedule slot first so a crash mid-evaluation doesn't spam duplicate firings
      repo.updateSchedule(schedule.id, { lastRunAt: nowIso, nextRunAt });

      const result = ingestAndEvaluateEvent({
        dedupeKey,
        type: trigger.eventType,
        source: 'scheduler',
        correlationId: `sched_${schedule.id}_${now.getTime()}`,
        payload: {
          scheduleId: schedule.id,
          triggerId: trigger.id,
          cronExpr: schedule.cronExpr,
          scheduledFor: schedule.nextRunAt,
          firedAt: nowIso,
        },
      }, now.getTime());

      if (!result.duplicate) {
        fired += 1;
        emitTaskEvent({
          type: 'schedule.fired',
          scheduleId: schedule.id,
          triggerId: trigger.id,
          dedupeKey,
          nextRunAt,
        });
      }
    } catch (err) {
      errors.push({
        scheduleId: schedule.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (!persistentTickInFlight) {
    persistentTickInFlight = true;
    void tickPersistentMissions(now)
      .catch((err) => {
        console.error('[nexus-scheduler] Persistent missions tick error:', err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        persistentTickInFlight = false;
      });
  }
  maybeRunBriefingTick(now);

  return { checked: due.length, fired, errors };
}

export function startScheduler(tickMs = DEFAULT_TICK_MS): void {
  if (!stopped) return;
  stopped = false;
  bindPersistentMissionKillSwitch();
  try { startTelegramPolling(); } catch { /* ignore */ }
  // Run once shortly after boot to catch up missed slots (idempotently via dedupeKey)
  try {
    tickScheduler();
  } catch (err) {
    console.error('[nexus-scheduler] Initial tick failed:', err instanceof Error ? err.message : String(err));
  }
  timer = setInterval(() => {
    if (ticking || stopped) return;
    ticking = true;
    try {
      tickScheduler();
    } catch (err) {
      console.error('[nexus-scheduler] Tick error:', err instanceof Error ? err.message : String(err));
    } finally {
      ticking = false;
    }
  }, tickMs);
}

export function stopScheduler(): void {
  stopped = true;
  stopTelegramPolling();
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

export function isSchedulerRunning(): boolean {
  return !stopped;
}
