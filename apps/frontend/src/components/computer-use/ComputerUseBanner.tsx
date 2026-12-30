import {
  pauseComputerUse,
  resetEmergencyStop,
  resumeComputerUse,
  triggerEmergencyStop,
  type ComputerUseStatus,
} from '../../utils/computerUseApi';

interface ComputerUseBannerProps {
  status: ComputerUseStatus;
  onStatusChange: (next: ComputerUseStatus) => void;
  onOpenPanel: () => void;
}

export function ComputerUseBanner({ status, onStatusChange, onOpenPanel }: ComputerUseBannerProps) {
  return (
    <div
      role="status"
      className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-1.5 text-[11.5px] ${
        status.emergencyStopped
          ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
          : status.controllingAgentName
            ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
            : 'border-amber-500/30 bg-amber-500/10 text-amber-200/90'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
          status.emergencyStopped ? 'bg-rose-500/30 text-rose-100' : 'bg-amber-500/25 text-amber-100'
        }`}>
          {status.emergencyStopped
            ? 'STOPPED · ALL AGENTS BLOCKED'
            : status.paused
              ? 'PAUSED'
              : status.settings?.mode === 'full_autonomous'
                ? 'FULL AUTONOMOUS'
                : 'COMPUTER USE'}
        </span>
        {status.emergencyStopped && (
          <span className="truncate font-medium text-rose-100">No desktop actions can execute</span>
        )}
        {status.controllingAgentName && (
          <span className="truncate font-medium">Agent: {status.controllingAgentName}</span>
        )}
        {status.currentTaskSummary && (
          <span className="truncate opacity-80">· Task: {status.currentTaskSummary}</span>
        )}
        {status.currentOperation && (
          <code className="rounded bg-black/25 px-1.5 py-0.5 text-[10.5px]">{status.currentOperation}</code>
        )}
        {!status.currentOperation && status.activeWindow && (
          <span className="truncate opacity-75">· Window: {status.activeWindow}</span>
        )}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onOpenPanel}
          className="rounded-md border border-white/15 bg-white/10 px-2 py-0.5 text-[11px] font-medium hover:bg-white/20 cursor-pointer"
        >
          Panel
        </button>
        {!status.emergencyStopped ? (
          <>
            <button
              type="button"
              onClick={() => void (status.paused ? resumeComputerUse() : pauseComputerUse()).then(onStatusChange).catch(() => {})}
              className="rounded-md border border-white/15 bg-white/10 px-2 py-0.5 text-[11px] font-medium hover:bg-white/20 cursor-pointer"
            >
              {status.paused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              onClick={() => void triggerEmergencyStop('Stop button from control bar').then(onStatusChange).catch(() => {})}
              className="rounded-md border border-rose-400/50 bg-rose-500/30 px-2 py-0.5 text-[11px] font-bold text-rose-100 hover:bg-rose-500/50 cursor-pointer"
            >
              STOP
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => void resetEmergencyStop().then(onStatusChange).catch(() => {})}
            className="rounded-md border border-amber-400/50 bg-amber-500/30 px-2 py-0.5 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/50 cursor-pointer"
          >
            Reset Stop
          </button>
        )}
      </div>
    </div>
  );
}
