import React from 'react';
import { Monitor, Radio, Play, Square, ShieldAlert, ExternalLink } from 'lucide-react';
import type { LiveSessionSnapshot } from '../../utils/liveApi';

export type NexusDesktopMode = 'COMPUTER_USE' | 'NEXUS_LIVE';

export interface NexusLiveModeBarProps {
  mode: NexusDesktopMode;
  onModeChange: (mode: NexusDesktopMode) => void;
  snapshot?: LiveSessionSnapshot | null;
  busy?: boolean;
  onOpenLive?: () => void;
  onStartLive?: () => void;
  onStopLive?: () => void;
  onReclaimControl?: () => void;
}

const STATE_STYLES: Record<string, string> = {
  ACTIVE: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300',
  CONNECTING: 'border-amber-500/50 bg-amber-500/15 text-amber-200',
  PAUSED: 'border-amber-500/50 bg-amber-500/15 text-amber-200',
  ERROR: 'border-rose-500/50 bg-rose-500/15 text-rose-200',
  IDLE: 'border-slate-600/60 bg-slate-800/70 text-slate-300',
  ENDED: 'border-slate-600/60 bg-slate-800/70 text-slate-400',
};

export const NexusLiveModeBar: React.FC<NexusLiveModeBarProps> = ({
  mode,
  onModeChange,
  snapshot,
  busy = false,
  onOpenLive,
  onStartLive,
  onStopLive,
  onReclaimControl,
}) => {
  const state = snapshot?.state ?? 'IDLE';
  const isRunning = state === 'ACTIVE' || state === 'CONNECTING';
  const costPolicy = snapshot?.config?.costPolicyMode ?? 'FREE_ONLY';
  const provider = snapshot?.activeProvider ?? 'local';
  const model = snapshot?.activeModel ?? '—';
  const spend = Number(snapshot?.estimatedSpendUsd ?? 0).toFixed(2);
  const badgeClass = STATE_STYLES[state] ?? STATE_STYLES.IDLE;

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700/70 bg-slate-900/90 px-3 py-2 text-xs text-slate-200 shadow-sm"
      role="region"
      aria-label="Przełącznik trybu Computer Use i NEXUS LIVE"
    >
      <div className="flex items-center gap-1 rounded-lg border border-slate-700/70 bg-slate-950/70 p-0.5">
        <button
          type="button"
          onClick={() => onModeChange('COMPUTER_USE')}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition ${
            mode === 'COMPUTER_USE'
              ? 'bg-sky-600 text-white shadow'
              : 'text-slate-400 hover:text-slate-100'
          }`}
          aria-pressed={mode === 'COMPUTER_USE'}
        >
          <Monitor className="h-3.5 w-3.5" />
          COMPUTER USE
        </button>
        <button
          type="button"
          onClick={() => onModeChange('NEXUS_LIVE')}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition ${
            mode === 'NEXUS_LIVE'
              ? 'bg-emerald-600 text-white shadow'
              : 'text-slate-400 hover:text-slate-100'
          }`}
          aria-pressed={mode === 'NEXUS_LIVE'}
        >
          <Radio className="h-3.5 w-3.5" />
          SKYDIVE · NEXUS LIVE
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wider ${badgeClass}`}>
          {state}
        </span>
        <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-300">
          {costPolicy}
        </span>
        <span className="max-w-[160px] truncate rounded-full border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] text-slate-300">
          {provider} / {model}
        </span>
        <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
          ${spend}
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        {onOpenLive && (
          <button
            type="button"
            onClick={onOpenLive}
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 font-semibold text-slate-200 hover:border-sky-500/60"
          >
            <ExternalLink className="h-3 w-3" />
            Otwórz Live
          </button>
        )}
        {!isRunning ? (
          onStartLive && (
            <button
              type="button"
              disabled={busy}
              onClick={onStartLive}
              className="flex items-center gap-1 rounded-lg border border-emerald-500/60 bg-emerald-600/90 px-2.5 py-1 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <Play className="h-3 w-3" />
              Start
            </button>
          )
        ) : (
          onStopLive && (
            <button
              type="button"
              disabled={busy}
              onClick={onStopLive}
              className="flex items-center gap-1 rounded-lg border border-rose-500/60 bg-rose-600/90 px-2.5 py-1 font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
            >
              <Square className="h-3 w-3" />
              Stop
            </button>
          )
        )}
        {onReclaimControl && (
          <button
            type="button"
            disabled={busy}
            onClick={onReclaimControl}
            className="flex items-center gap-1 rounded-lg border border-amber-500/50 bg-amber-500/15 px-2.5 py-1 font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
          >
            <ShieldAlert className="h-3 w-3" />
            Przejmij kontrolę
          </button>
        )}
      </div>
    </div>
  );
};
