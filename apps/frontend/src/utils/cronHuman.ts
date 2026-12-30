export type ScheduleFrequency = 'daily' | 'weekdays' | 'weekly' | 'hourly' | 'once';

export interface ScheduleChoice {
  frequency: ScheduleFrequency;
  time: string; // HH:MM
  weekday: number; // 0=Nd, 1=Pn .. 6=Sb
  onceDate: string; // YYYY-MM-DD
  isCustom: boolean;
}

export const FREQUENCY_OPTIONS: Array<{ id: ScheduleFrequency; label: string }> = [
  { id: 'daily', label: 'Codziennie' },
  { id: 'weekdays', label: 'W dni robocze' },
  { id: 'weekly', label: 'Co tydzień' },
  { id: 'hourly', label: 'Co godzinę' },
  { id: 'once', label: 'Jednorazowo' },
];

export const WEEKDAY_OPTIONS: Array<{ value: number; short: string; label: string }> = [
  { value: 1, short: 'pon.', label: 'Poniedziałek' },
  { value: 2, short: 'wt.', label: 'Wtorek' },
  { value: 3, short: 'śr.', label: 'Środa' },
  { value: 4, short: 'czw.', label: 'Czwartek' },
  { value: 5, short: 'pt.', label: 'Piątek' },
  { value: 6, short: 'sob.', label: 'Sobota' },
  { value: 0, short: 'niedz.', label: 'Niedziela' },
];

const pad2 = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0');

export function defaultOnceDate(): string {
  const d = new Date(Date.now() + 86_400_000);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function buildCronFromChoice(choice: Pick<ScheduleChoice, 'frequency' | 'time' | 'weekday' | 'onceDate'>): string {
  const [rawH = '8', rawM = '0'] = (choice.time || '08:00').split(':');
  const h = Math.min(23, Math.max(0, Number(rawH) || 0));
  const m = Math.min(59, Math.max(0, Number(rawM) || 0));
  switch (choice.frequency) {
    case 'hourly':
      return `${m} * * * *`;
    case 'weekdays':
      return `${m} ${h} * * 1-5`;
    case 'weekly':
      return `${m} ${h} * * ${choice.weekday}`;
    case 'once': {
      const [, rawMo = '1', rawD = '1'] = (choice.onceDate || defaultOnceDate()).split('-');
      const mo = Math.min(12, Math.max(1, Number(rawMo) || 1));
      const day = Math.min(31, Math.max(1, Number(rawD) || 1));
      return `${m} ${h} ${day} ${mo} *`;
    }
    case 'daily':
    default:
      return `${m} ${h} * * *`;
  }
}

export function parseCronToChoice(cron: string): ScheduleChoice {
  const parts = String(cron || '').trim().split(/\s+/);
  const fallback: ScheduleChoice = { frequency: 'daily', time: '08:00', weekday: 1, onceDate: defaultOnceDate(), isCustom: true };
  if (parts.length !== 5) return fallback;
  const [min, hour, dom, mon, dow] = parts;
  if (!/^\d{1,2}$/.test(min)) return fallback;
  const m = pad2(Number(min));

  if (hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    return { frequency: 'hourly', time: `00:${m}`, weekday: 1, onceDate: defaultOnceDate(), isCustom: false };
  }
  if (!/^\d{1,2}$/.test(hour)) return fallback;
  const time = `${pad2(Number(hour))}:${m}`;

  if (dom === '*' && mon === '*' && dow === '*') {
    return { frequency: 'daily', time, weekday: 1, onceDate: defaultOnceDate(), isCustom: false };
  }
  if (dom === '*' && mon === '*' && (dow === '1-5' || dow === 'MON-FRI')) {
    return { frequency: 'weekdays', time, weekday: 1, onceDate: defaultOnceDate(), isCustom: false };
  }
  if (dom === '*' && mon === '*' && /^[0-7]$/.test(dow)) {
    const wd = Number(dow) === 7 ? 0 : Number(dow);
    return { frequency: 'weekly', time, weekday: wd, onceDate: defaultOnceDate(), isCustom: false };
  }
  if (/^\d{1,2}$/.test(dom) && /^\d{1,2}$/.test(mon) && dow === '*') {
    const year = new Date().getFullYear();
    return { frequency: 'once', time, weekday: 1, onceDate: `${year}-${pad2(Number(mon))}-${pad2(Number(dom))}`, isCustom: false };
  }
  return fallback;
}

export function describeCronPl(cron: string): string {
  const parsed = parseCronToChoice(cron);
  if (parsed.isCustom) return `Własny: ${cron}`;
  switch (parsed.frequency) {
    case 'hourly':
      return `Co godzinę (:${parsed.time.split(':')[1]})`;
    case 'daily':
      return `Codziennie o ${parsed.time}`;
    case 'weekdays':
      return `W dni robocze o ${parsed.time}`;
    case 'weekly': {
      const wd = WEEKDAY_OPTIONS.find((w) => w.value === parsed.weekday)?.short ?? 'pon.';
      return `Co tydzień (${wd}) o ${parsed.time}`;
    }
    case 'once': {
      const [, mo, d] = parsed.onceDate.split('-');
      return `Jednorazowo: ${d}.${mo} o ${parsed.time}`;
    }
  }
}
