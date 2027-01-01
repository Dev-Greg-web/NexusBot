import { Camera, Monitor } from 'lucide-react';
import type { ComputerUseStatus } from '../../utils/computerUseApi';

export function ComputerUseDesktopTab(props: {
  status: ComputerUseStatus | null;
  busy: boolean;
  onRefreshScreenshot: () => void;
}) {
  const { status, busy, onRefreshScreenshot } = props;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[12px] text-[var(--nx-text-muted)]">
          <span>Active window: <strong className="text-[var(--nx-text)]">{status?.activeWindow ?? '—'}</strong></span>
          <span className="mx-2">·</span>
          <span>Resolution: <strong className="text-[var(--nx-text)]">{status?.screenResolution ?? '—'}</strong></span>
          <span className="mx-2">·</span>
          <span>Operation: <strong className="text-[var(--nx-text)]">{status?.currentOperation ?? 'Idle'}</strong></span>
        </div>
        <button
          type="button"
          disabled={busy || Boolean(status?.emergencyStopped)}
          onClick={onRefreshScreenshot}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 text-[12px] font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <Camera className="h-3.5 w-3.5" /> Refresh Screenshot
        </button>
      </div>
      {status?.latestScreenshot ? (
        <div className="overflow-hidden rounded-xl border border-[var(--nx-border)] bg-black/40">
          <img
            src={status.latestScreenshot.dataUrl}
            alt="Live Windows Desktop Screenshot"
            className="max-h-[460px] w-full object-contain"
          />
          <div className="border-t border-[var(--nx-border)] px-3 py-1.5 text-[11px] text-[var(--nx-text-muted)]">
            Captured: {new Date(status.latestScreenshot.capturedAt).toLocaleString()}
          </div>
        </div>
      ) : (
        <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--nx-border)] bg-[var(--nx-surface)]/40 text-center">
          <Monitor className="h-8 w-8 text-[var(--nx-text-muted)] opacity-50" />
          <p className="mt-2 text-[13px] font-medium text-[var(--nx-text-secondary)]">No screenshot captured yet</p>
          <p className="mt-1 text-[12px] text-[var(--nx-text-muted)]">Click "Refresh Screenshot" to capture the real Windows desktop.</p>
        </div>
      )}
      {status?.lastError && <p className="text-[11.5px] text-rose-400">Last error: {status.lastError}</p>}
      {status?.lastConnectedAt && (
        <p className="text-[11px] text-[var(--nx-text-muted)]">
          Last successful connection: {new Date(status.lastConnectedAt).toLocaleString()}
        </p>
      )}
    </div>
  );
}
