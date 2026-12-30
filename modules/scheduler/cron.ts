/**
 * Minimal zero-dependency 5-field cron expression parser & next-run calculator (UTC).
 * Format: "minute hour day-of-month month day-of-week"
 * Supports: *, lists (a,b), ranges (a-b), steps (*\/n, a-b\/n), Sunday as 0 or 7.
 */

export interface ParsedCron {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  domWildcard: boolean;
  dowWildcard: boolean;
}

function parseField(raw: string, min: number, max: number, normalizeSevenToZero = false): Set<number> {
  const result = new Set<number>();
  const parts = raw.split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) throw new Error(`Empty cron segment in "${raw}"`);

    const stepSplit = trimmed.split('/');
    if (stepSplit.length > 2) throw new Error(`Invalid step syntax "${trimmed}"`);
    const rangePart = stepSplit[0];
    const step = stepSplit[1] !== undefined ? Number(stepSplit[1]) : 1;
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`Invalid step value "${stepSplit[1]}"`);
    }

    let start = min;
    let end = max;
    if (rangePart !== '*') {
      const rangeSplit = rangePart.split('-');
      if (rangeSplit.length === 1) {
        const val = Number(rangeSplit[0]);
        if (!Number.isInteger(val)) throw new Error(`Invalid value "${rangePart}"`);
        start = val;
        end = stepSplit[1] !== undefined ? max : val;
      } else if (rangeSplit.length === 2) {
        start = Number(rangeSplit[0]);
        end = Number(rangeSplit[1]);
        if (!Number.isInteger(start) || !Number.isInteger(end)) {
          throw new Error(`Invalid range "${rangePart}"`);
        }
      } else {
        throw new Error(`Invalid range syntax "${rangePart}"`);
      }
    }

    const upperBound = normalizeSevenToZero && max === 6 ? 7 : max;
    if (start < min || end > upperBound || start > end) {
      throw new Error(`Value out of range [${min}-${upperBound}] in "${trimmed}"`);
    }

    for (let v = start; v <= end; v += step) {
      result.add(normalizeSevenToZero && v === 7 ? 0 : v);
    }
  }
  if (result.size === 0) throw new Error(`Cron field "${raw}" matched no values`);
  return result;
}

export function parseCron(expr: string): ParsedCron {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new Error(`Expected 5 cron fields (min hour dom mon dow), got ${fields.length}`);
  }
  return {
    minutes: parseField(fields[0], 0, 59),
    hours: parseField(fields[1], 0, 23),
    daysOfMonth: parseField(fields[2], 1, 31),
    months: parseField(fields[3], 1, 12),
    daysOfWeek: parseField(fields[4], 0, 6, true),
    domWildcard: fields[2].trim() === '*',
    dowWildcard: fields[4].trim() === '*',
  };
}

export function validateCron(expr: string): { ok: boolean; error?: string } {
  try {
    parseCron(expr);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function matchesCron(parsed: ParsedCron, date: Date): boolean {
  const month = date.getUTCMonth() + 1;
  const dom = date.getUTCDate();
  const dow = date.getUTCDay();
  const hour = date.getUTCHours();
  const minute = date.getUTCMinutes();

  if (!parsed.months.has(month)) return false;
  if (!parsed.hours.has(hour)) return false;
  if (!parsed.minutes.has(minute)) return false;

  if (!parsed.domWildcard && !parsed.dowWildcard) {
    return parsed.daysOfMonth.has(dom) || parsed.daysOfWeek.has(dow);
  }
  return parsed.daysOfMonth.has(dom) && parsed.daysOfWeek.has(dow);
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function getDatePartsInTz(date: Date, timezone?: string): { month: number; dom: number; dow: number; hour: number; minute: number } {
  if (!timezone || timezone.toUpperCase() === 'UTC') {
    return {
      month: date.getUTCMonth() + 1,
      dom: date.getUTCDate(),
      dow: date.getUTCDay(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
    };
  }
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hourVal = Number(get('hour'));
  return {
    month: Number(get('month')),
    dom: Number(get('day')),
    dow: WEEKDAY_MAP[get('weekday')] ?? date.getUTCDay(),
    hour: hourVal === 24 ? 0 : hourVal,
    minute: Number(get('minute')),
  };
}

/**
 * Computes the next UTC Date strictly after `fromDate` that matches `expr` in optional IANA `timezone`.
 * Bounds search to 4 years (covering leap years) to prevent infinite loops.
 */
export function getNextRunAt(expr: string, fromDate: Date = new Date(), timezone?: string): Date {
  const parsed = parseCron(expr);
  const tz = timezone && timezone.toUpperCase() !== 'UTC' && isValidTimezone(timezone) ? timezone : undefined;
  const candidate = new Date(fromDate.getTime());
  candidate.setUTCSeconds(0, 0);
  candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);

  const maxLimit = fromDate.getTime() + 4 * 366 * 24 * 60 * 60 * 1000;
  while (candidate.getTime() <= maxLimit) {
    const p = getDatePartsInTz(candidate, tz);
    if (!parsed.months.has(p.month)) {
      candidate.setUTCDate(candidate.getUTCDate() + 1);
      if (!tz) {
        candidate.setUTCMonth(candidate.getUTCMonth() + 1, 1);
        candidate.setUTCHours(0, 0, 0, 0);
      }
      continue;
    }
    const domMatch = parsed.daysOfMonth.has(p.dom);
    const dowMatch = parsed.daysOfWeek.has(p.dow);
    const dayOk = !parsed.domWildcard && !parsed.dowWildcard
      ? domMatch || dowMatch
      : domMatch && dowMatch;
    if (!dayOk) {
      if (!tz) {
        candidate.setUTCDate(candidate.getUTCDate() + 1);
        candidate.setUTCHours(0, 0, 0, 0);
      } else {
        candidate.setUTCHours(candidate.getUTCHours() + 1, 0, 0, 0);
      }
      continue;
    }
    if (!parsed.hours.has(p.hour)) {
      candidate.setUTCHours(candidate.getUTCHours() + 1, 0, 0, 0);
      continue;
    }
    if (parsed.minutes.has(p.minute)) {
      return candidate;
    }
    candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);
  }
  throw new Error(`Could not find next run within 4 years for cron "${expr}"`);
}

export function buildScheduleDedupeKey(scheduleId: string, slotDate: Date): string {
  const isoMinute = slotDate.toISOString().slice(0, 16) + 'Z';
  return `sched_${scheduleId}:${isoMinute}`;
}
