import type { Sm2Rating, Sm2State } from './learningTypes.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_EASE = 1.3;

export function rateCard(state: Partial<Sm2State>, rating: Sm2Rating, nowMs = Date.now()): Sm2State {
  const reps = Math.max(0, Math.round(state.reps ?? 0));
  const prevInterval = Math.max(0, Number(state.intervalDays ?? 0));
  let easeFactor = Math.max(MIN_EASE, Number(state.easeFactor ?? 2.5));
  let lapses = Math.max(0, Math.round(state.lapses ?? 0));

  let nextReps = reps;
  let nextIntervalDays = 1;

  if (rating === 1) {
    // Again: reset reps and increment lapses
    nextReps = 0;
    nextIntervalDays = 0; // due again immediately / within 10 min
    lapses += 1;
    easeFactor = Math.max(MIN_EASE, Number((easeFactor - 0.2).toFixed(2)));
    return {
      reps: nextReps,
      intervalDays: nextIntervalDays,
      easeFactor,
      lapses,
      dueAt: new Date(nowMs + 10 * 60 * 1000).toISOString(),
    };
  }

  if (rating === 2) {
    // Hard
    nextReps = reps + 1;
    nextIntervalDays = reps === 0 ? 1 : Math.max(1, Number((prevInterval * 1.2).toFixed(2)));
    easeFactor = Math.max(MIN_EASE, Number((easeFactor - 0.15).toFixed(2)));
  } else if (rating === 3) {
    // Good
    nextReps = reps + 1;
    if (reps === 0) nextIntervalDays = 1;
    else if (reps === 1) nextIntervalDays = 6;
    else nextIntervalDays = Math.max(1, Number((prevInterval * easeFactor).toFixed(2)));
  } else {
    // Easy (4)
    nextReps = reps + 1;
    if (reps === 0) nextIntervalDays = 4;
    else if (reps === 1) nextIntervalDays = 10;
    else nextIntervalDays = Math.max(2, Number((prevInterval * easeFactor * 1.3).toFixed(2)));
    easeFactor = Number((easeFactor + 0.15).toFixed(2));
  }

  return {
    reps: nextReps,
    intervalDays: nextIntervalDays,
    easeFactor,
    lapses,
    dueAt: new Date(nowMs + nextIntervalDays * DAY_MS).toISOString(),
  };
}

export function formatIntervalLabel(days: number): string {
  if (days <= 0) return '10m';
  if (days < 1) return `${Math.max(1, Math.round(days * 24))}h`;
  if (days < 30) return `${Math.round(days)}d`;
  const months = days / 30;
  return `${months.toFixed(1)}mo`;
}
