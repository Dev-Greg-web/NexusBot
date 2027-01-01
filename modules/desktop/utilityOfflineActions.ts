import { randomBytes, randomInt } from 'node:crypto';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { emitTransientEvent } from '../../shared/event-hub/eventHub.ts';
import { writeSystemClipboard } from './clipboardOfflineActions.ts';
import {
  offlineCloudUnavailable,
  offlineError,
  offlineFact,
  offlineOk,
  type OfflineActionResult,
} from './offlineActionResult.ts';

interface ActiveTimer {
  id: string;
  label: string;
  endsAt: number;
  handle: ReturnType<typeof setTimeout>;
}

const activeTimers = new Map<string, ActiveTimer>();
let timerSeq = 1;

// Safe arithmetic parser without eval() / Function()
function evalSafeExpression(expr: string): number | null {
  const tokens = expr.match(/\d+(?:\.\d+)?|[()+\-*/^]/g);
  if (!tokens || tokens.join('') !== expr.replace(/\s+/g, '')) return null;
  let pos = 0;

  const parsePrimary = (): number | null => {
    const tok = tokens[pos];
    if (!tok) return null;
    if (tok === '(') {
      pos++;
      const val = parseAddSub();
      if (val === null || tokens[pos] !== ')') return null;
      pos++;
      return val;
    }
    if (tok === '-') {
      pos++;
      const val = parsePrimary();
      return val === null ? null : -val;
    }
    const num = Number(tok);
    if (!Number.isFinite(num)) return null;
    pos++;
    return num;
  };

  const parsePower = (): number | null => {
    const base = parsePrimary();
    if (base === null) return null;
    if (tokens[pos] === '^') {
      pos++;
      const exp = parsePower();
      return exp === null ? null : Math.pow(base, exp);
    }
    return base;
  };

  const parseMulDiv = (): number | null => {
    let left = parsePower();
    if (left === null) return null;
    while (tokens[pos] === '*' || tokens[pos] === '/') {
      const op = tokens[pos++];
      const right = parsePower();
      if (right === null) return null;
      if (op === '/') {
        if (right === 0) return null;
        left /= right;
      } else {
        left *= right;
      }
    }
    return left;
  };

  const parseAddSub = (): number | null => {
    let left = parseMulDiv();
    if (left === null) return null;
    while (tokens[pos] === '+' || tokens[pos] === '-') {
      const op = tokens[pos++];
      const right = parseMulDiv();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const result = parseAddSub();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) return null;
  return result;
}

function formatNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(4)));
}

export function calculateOfflinePolish(rawText: string): number | null {
  let s = rawText.trim().replace(/^(?:ile\s+(?:to|jest)|oblicz|policz)\s+/i, '').replace(/[=?]+$/g, '').trim();
  s = s.replace(/,/g, '.');

  const pctMatch = /^(\d+(?:\.\d+)?)\s*(?:%|procent)\s+z\s+(\d+(?:\.\d+)?)$/i.exec(s);
  if (pctMatch) return (Number(pctMatch[1]) / 100) * Number(pctMatch[2]);

  const sqrtMatch = /^pierwiastek\s+z\s+(\d+(?:\.\d+)?)$/i.exec(s);
  if (sqrtMatch) {
    const val = Number(sqrtMatch[1]);
    return val < 0 ? null : Math.sqrt(val);
  }

  const sqMatch = /^(\d+(?:\.\d+)?)\s+do\s+kwadratu$/i.exec(s);
  if (sqMatch) return Math.pow(Number(sqMatch[1]), 2);

  s = s
    .replace(/\bplus\b/gi, '+')
    .replace(/\bminus\b/gi, '-')
    .replace(/\b(?:razy|pomno[żz]one\s+przez)\b/gi, '*')
    .replace(/\b(?:podziel(?:i[ćc]|one)?\s+na|przez)\b/gi, '/')
    .replace(/[×x]/gi, '*')
    .replace(/÷/g, '/');

  if (!/^[\d.\s()+\-*/^]+$/.test(s) || !/[+\-*/^]/.test(s)) return null;
  return evalSafeExpression(s);
}

export function convertUnitOffline(rawText: string): string | null {
  const m = /^(?:przelicz\s+)?(-?\d+(?:[.,]\d+)?)\s*(°?c|°?f|c|f|km|mil(?:e|a)?|mi|m|ft|st[óo]p|kg|lb|funt(?:[óo]w|y)?|mb|gb|tb|px|rem)\s+na\s+(°?c|°?f|c|f|km|mil(?:e|a)?|mi|m|ft|st[óo]p|kg|lb|funt(?:[óo]w|y)?|mb|gb|tb|px|rem)$/i.exec(rawText.trim());
  if (!m) return null;
  const val = Number(m[1].replace(',', '.'));
  const normUnit = (u: string) => {
    const l = u.toLowerCase().replace('°', '');
    if (l === 'mil' || l === 'mile' || l === 'mila' || l === 'mi') return 'mi';
    if (l === 'stóp' || l === 'stop' || l === 'ft') return 'ft';
    if (l === 'funt' || l === 'funty' || l === 'funtów' || l === 'lb') return 'lb';
    return l;
  };
  const from = normUnit(m[2]);
  const to = normUnit(m[3]);
  const pair = `${from}->${to}`;
  const out = (n: number, unit: string) => `${formatNumber(n)} ${unit}`;

  switch (pair) {
    case 'km->mi': return out(val * 0.621371, 'mi');
    case 'mi->km': return out(val / 0.621371, 'km');
    case 'm->ft': return out(val * 3.28084, 'ft');
    case 'ft->m': return out(val / 3.28084, 'm');
    case 'kg->lb': return out(val * 2.20462, 'lb');
    case 'lb->kg': return out(val / 2.20462, 'kg');
    case 'mb->gb': return out(val / 1024, 'GB');
    case 'gb->mb': return out(val * 1024, 'MB');
    case 'gb->tb': return out(val / 1024, 'TB');
    case 'tb->gb': return out(val * 1024, 'GB');
    case 'c->f': return out((val * 9) / 5 + 32, '°F');
    case 'f->c': return out(((val - 32) * 5) / 9, '°C');
    case 'px->rem': return out(val / 16, 'rem');
    case 'rem->px': return out(val * 16, 'px');
    default: return null;
  }
}

export function generateSecurePassword(length = 20): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_+=';
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

export function listActiveTimers(): Array<{ id: string; label: string; remainingSec: number }> {
  const now = Date.now();
  return [...activeTimers.values()].map((tm) => ({
    id: tm.id, label: tm.label, remainingSec: Math.max(0, Math.round((tm.endsAt - now) / 1000)),
  }));
}

export function cancelAllTimers(): number {
  const count = activeTimers.size;
  for (const tm of activeTimers.values()) clearTimeout(tm.handle);
  activeTimers.clear();
  return count;
}

export function matchUtilityOfflineCommand(rawText: string): OfflineActionResult | null {
  const started = performance.now();
  const t = rawText.trim().replace(/[.!?]+$/g, '').trim();
  if (!t) return null;

  // Coin / Random
  if (/^(?:rzu[ćc]\s+monet[ąa]|orze[łl]\s+czy\s+reszka)$/i.test(t)) {
    return offlineFact('utility:coin', randomInt(0, 2) === 0 ? 'Orzeł.' : 'Reszka.', performance.now() - started);
  }
  const rnd = /^wylosuj\s+(?:liczb[ęe]\s+)?od\s+(-?\d+)\s+do\s+(-?\d+)$/i.exec(t);
  if (rnd) {
    const a = Number(rnd[1]), b = Number(rnd[2]);
    const lo = Math.min(a, b), hi = Math.max(a, b);
    return offlineFact('utility:random', `${randomInt(lo, hi + 1)}.`, performance.now() - started);
  }

  // Password generator (clipboard ONLY — never returned, logged, or spoken!)
  if (/^(?:wygeneruj\s+(?:nowe\s+)?has[łl]o|generator\s+has[łl]a|password\s+gen)$/i.test(t)) {
    if (getRuntimeConfig().isCloud) return offlineCloudUnavailable('utility:password_gen', performance.now() - started);
    const pwd = generateSecurePassword(20);
    const ok = writeSystemClipboard(pwd);
    return ok ? offlineOk('utility:password_gen', performance.now() - started) : offlineError('utility:password_gen', 'ACTION_FAILED', 'nie udało się zapisać hasła do schowka', performance.now() - started);
  }

  // Timers & reminders
  const timerMatch = /^(?:ustaw\s+minutnik\s+na\s+|przypomnij\s+(?:mi\s+)?za\s+)(\d+)\s*(sekund|sekundy|sek|minut|minuty|min|godzin|godziny|godz|h)(?:\s+o\s+(.+))?$/i.exec(t);
  if (timerMatch) {
    const amount = Number(timerMatch[1]);
    const unit = timerMatch[2].toLowerCase();
    const mult = unit.startsWith('s') ? 1000 : unit.startsWith('g') || unit === 'h' ? 3_600_000 : 60_000;
    const ms = Math.max(1000, Math.min(86_400_000, amount * mult));
    const id = `timer_${timerSeq++}`;
    const label = timerMatch[3]?.trim() || 'Minutnik zakończony';
    const handle = setTimeout(() => {
      activeTimers.delete(id);
      try {
        emitTransientEvent({
          type: 'notification.created',
          notification: { id, title: 'Przypomnienie NEXUS', body: label, level: 'info', read: false, createdAt: new Date().toISOString() },
        } as never);
      } catch { /* ignore if hub uninitialized */ }
    }, ms);
    if (typeof handle.unref === 'function') handle.unref();
    activeTimers.set(id, { id, label, endsAt: Date.now() + ms, handle });
    return offlineOk('utility:timer', performance.now() - started, { data: { id, durationMs: ms } });
  }
  if (/^(?:anuluj\s+minutniki|wyczy[śs][ćc]\s+minutniki)$/i.test(t)) {
    const n = cancelAllTimers();
    return offlineFact('utility:timer_cancel', `Anulowano: ${n}.`, performance.now() - started);
  }

  // Unit conversion
  const unit = convertUnitOffline(t);
  if (unit) return offlineFact('utility:unit_convert', `${unit}.`, performance.now() - started);

  // Safe calculator (no eval)
  const calc = calculateOfflinePolish(t);
  if (calc !== null) return offlineFact('utility:calculator', `${formatNumber(calc)}.`, performance.now() - started);

  return null;
}
