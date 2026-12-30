import { describe, expect, it } from 'vitest';
import { buildScheduleDedupeKey, getNextRunAt, matchesCron, parseCron, validateCron } from '../../modules/scheduler/cron.ts';

describe('Phase 3 — cron parser & next-run math', () => {
  it('validates standard 5-field cron expressions and rejects invalid ones', () => {
    expect(validateCron('* * * * *').ok).toBe(true);
    expect(validateCron('*/15 8-18 * * 1-5').ok).toBe(true);
    expect(validateCron('0 0 1,15 * 7').ok).toBe(true);

    expect(validateCron('invalid').ok).toBe(false);
    expect(validateCron('60 * * * *').ok).toBe(false);
    expect(validateCron('* 24 * * *').ok).toBe(false);
    expect(validateCron('*/0 * * * *').ok).toBe(false);
    expect(validateCron('5-2 * * * *').ok).toBe(false);
  });

  it('matches Sunday as both 0 and 7', () => {
    const parsed = parseCron('30 9 * * 7');
    const sunday = new Date('2026-12-27T09:30:00.000Z'); // Sunday
    const monday = new Date('2026-12-28T09:30:00.000Z');
    expect(matchesCron(parsed, sunday)).toBe(true);
    expect(matchesCron(parsed, monday)).toBe(false);
  });

  it('computes strictly-future nextRunAt for steps and daily times', () => {
    const base = new Date('2026-12-23T10:15:30.000Z');
    const nextStep = getNextRunAt('*/15 * * * *', base);
    expect(nextStep.toISOString()).toBe('2026-12-23T10:30:00.000Z');

    const nextMorning = getNextRunAt('0 8 * * *', base);
    expect(nextMorning.toISOString()).toBe('2026-12-24T08:00:00.000Z');
  });

  it('builds deterministic minute-granularity dedupe keys', () => {
    const slot = new Date('2026-12-23T08:00:42.123Z');
    expect(buildScheduleDedupeKey('sch_1', slot)).toBe('sched_sch_1:2026-12-23T08:00Z');
  });
});
