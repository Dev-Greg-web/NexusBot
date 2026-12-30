export type StatusBadgeTone = 'amber' | 'blue' | 'emerald' | 'zinc' | 'rose';

export interface StatusBadgeMeta {
  label: string;
  tone: StatusBadgeTone;
  className: string;
}

const WAITING_STATUS_SET = new Set([
  'awaiting_user',
  'awaiting_human_auth',
  'waiting',
  'waiting_approval',
  'needs_approval',
]);

const WORKING_STATUS_SET = new Set([
  'running',
  'working',
  'thinking',
  'streaming',
  'generating',
]);

const DONE_STATUS_SET = new Set(['completed', 'done', 'verified', 'passed']);
const CANCELLED_STATUS_SET = new Set(['cancelled', 'canceled', 'aborted', 'stopped']);

export function getStatusBadgeMeta(status?: string | null): StatusBadgeMeta {
  const key = String(status ?? '').trim().toLowerCase();
  if (WAITING_STATUS_SET.has(key)) {
    return {
      label: 'Oczekuje na odpowiedź',
      tone: 'amber',
      className: 'border-amber-400/35 bg-amber-500/12 text-amber-300',
    };
  }
  if (WORKING_STATUS_SET.has(key)) {
    return {
      label: 'Pracuje',
      tone: 'blue',
      className: 'border-blue-400/35 bg-blue-500/12 text-blue-300',
    };
  }
  if (DONE_STATUS_SET.has(key)) {
    return {
      label: 'Gotowe',
      tone: 'emerald',
      className: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300',
    };
  }
  if (CANCELLED_STATUS_SET.has(key)) {
    return {
      label: 'Anulowano',
      tone: 'zinc',
      className: 'border-zinc-500/30 bg-zinc-500/10 text-zinc-300',
    };
  }
  if (key === 'failed' || key === 'error') {
    return {
      label: 'Błąd',
      tone: 'rose',
      className: 'border-rose-400/35 bg-rose-500/10 text-rose-300',
    };
  }
  return {
    label: key || 'Nieznany',
    tone: 'zinc',
    className: 'border-white/10 bg-white/[0.04] text-zinc-300',
  };
}
