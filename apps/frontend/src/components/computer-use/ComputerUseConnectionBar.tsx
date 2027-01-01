import { Pause, Play, Power, RefreshCw, Square } from 'lucide-react';
import type { ComputerUseStatus } from '../../utils/computerUseApi';

export function ComputerUseConnectionBar(props: {
  status: ComputerUseStatus | null;
  busy: boolean;
  onStart: () => void;
  onReconnect: () => void;
  onPauseToggle: () => void;
  onCancel: () => void;
  onStop: () => void;
}) {
  const { status, busy, onStart, onReconnect, onPauseToggle, onCancel, onStop } = props;
  const badge = (ok: boolean, label: string) => (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400' : 'border-zinc-500/30 bg-zinc-500/10 text-zinc-400'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
      {label}
    </span>
  );
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--nx-border)] bg-[var(--nx-surface)]/40 px-5 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        {badge(Boolean(status?.installed), status?.installed ? 'Installed' : 'Not Installed')}
        {badge(Boolean(status?.running), status?.running ? 'Running' : 'Stopped')}
        {badge(
          Boolean(status?.connected && (!status?.lifecycleState || status.lifecycleState === 'CONNECTED')),
          status?.connected && (!status?.lifecycleState || status.lifecycleState === 'CONNECTED')
            ? 'MCP Connected'
            : status?.lifecycleState === 'CONNECTING' || status?.lifecycleState === 'STARTING'
              ? status.lifecycleState
              : status?.lifecycleState === 'FAILED' ? 'Failed' : 'Disconnected',
        )}
        <span className="text-[11.5px] text-[var(--nx-text-muted)]">
          Tools: <strong className="text-[var(--nx-text)]">{status?.toolCount ?? 0}</strong> ({status?.deskMcpToolCount ?? 0} desk-mcp · {status?.localFsToolCount ?? 0} fs · {status?.localShellToolCount ?? 0} shell)
        </span>
        {status?.lastError && !status?.connected && (
          <span className="max-w-xs truncate rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-[11px] text-rose-300" title={status.lastError}>{status.lastError}</span>
        )}
        {status?.settings.mode === 'full_autonomous' && (
          <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-amber-300">FULL AUTONOMOUS</span>
        )}
        {status?.controllingAgentName && (
          <span className="rounded-full border border-cyan-500/30 bg-cyan-500/15 px-2.5 py-0.5 text-[11px] font-medium text-cyan-300">Controlling: {status.controllingAgentName}</span>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        {!status?.connected ? (
          <>
            <button type="button" disabled={busy || Boolean(status?.emergencyStopped)} onClick={onStart} className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 text-[11.5px] font-medium text-emerald-400 hover:bg-emerald-500/20 disabled:opacity-40 cursor-pointer">
              <Power className="h-3 w-3" /> Start
            </button>
            <button type="button" disabled={busy || Boolean(status?.emergencyStopped) || !status?.installed} onClick={onReconnect} className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[11.5px] font-medium text-[var(--nx-text-secondary)] hover:text-[var(--nx-text)] disabled:opacity-40 cursor-pointer">
              <RefreshCw className={`h-3 w-3 ${busy || status?.reconnecting ? 'animate-spin' : ''}`} /> Reconnect
            </button>
          </>
        ) : (
          <>
            <button type="button" disabled={busy || Boolean(status?.emergencyStopped)} onClick={onPauseToggle} className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[11.5px] font-medium text-[var(--nx-text-secondary)] hover:text-[var(--nx-text)] disabled:opacity-40 cursor-pointer">
              {status.paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
              {status.paused ? 'Resume' : 'Pause'}
            </button>
            <button type="button" disabled={busy} onClick={onCancel} className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[11.5px] font-medium text-[var(--nx-text-secondary)] hover:text-[var(--nx-text)] cursor-pointer">
              <Square className="h-3 w-3" /> Cancel
            </button>
            <button type="button" disabled={busy || Boolean(status?.emergencyStopped)} onClick={onReconnect} className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[11.5px] font-medium text-[var(--nx-text-secondary)] hover:text-[var(--nx-text)] disabled:opacity-40 cursor-pointer">
              <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} /> Reconnect
            </button>
            <button type="button" disabled={busy} onClick={onStop} className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-[11.5px] font-medium text-rose-400 hover:bg-rose-500/20 cursor-pointer">Stop</button>
          </>
        )}
      </div>
    </div>
  );
}
