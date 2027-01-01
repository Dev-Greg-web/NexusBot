import { OctagonAlert } from 'lucide-react';
import type { ComputerUseStatus, PendingApproval } from '../../utils/computerUseApi';

export function ComputerUseAlerts(props: {
  status: ComputerUseStatus | null;
  error: string | null;
  approvals: PendingApproval[];
  onResolve: (id: string, approve: boolean) => void;
}) {
  const { status, error, approvals, onResolve } = props;
  return (
    <>
      {status?.emergencyStopped && (
        <div role="alert" className="rounded-xl border border-rose-500/50 bg-rose-500/15 p-3.5 text-rose-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13px] font-bold">
              <OctagonAlert className="h-4.5 w-4.5 text-rose-400" />
              <span>STOPPED — Global Computer Use Lock Active</span>
            </div>
            <span className="rounded-full bg-rose-500/30 px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-rose-100">
              All Agents Blocked
            </span>
          </div>
          <p className="mt-1 text-[12px] text-rose-200/90">
            No new desktop, mouse, keyboard, filesystem, or terminal actions can execute. Pending/queued actions have been cancelled.
            {status.emergencyReason ? ` Reason: ${status.emergencyReason}` : ''}
            {status.emergencyStoppedAt ? ` (${new Date(status.emergencyStoppedAt).toLocaleString()})` : ''}
          </p>
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[12.5px] text-rose-400">
          {error}
        </div>
      )}
      {approvals.length > 0 && (
        <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5">
          <p className="text-[12px] font-semibold text-amber-400">Pending Approvals ({approvals.length})</p>
          {approvals.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-panel)] p-2.5">
              <div className="min-w-0">
                <p className="text-[12.5px] font-medium text-[var(--nx-text)]">
                  {a.agentName} → <code>{a.toolName}</code>
                </p>
                <p className="text-[11.5px] text-[var(--nx-text-muted)]">{a.reason}</p>
              </div>
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={() => onResolve(a.id, true)} className="rounded-lg bg-emerald-500/20 px-2.5 py-1 text-[11.5px] font-semibold text-emerald-400 hover:bg-emerald-500/30 cursor-pointer">
                  Approve
                </button>
                <button type="button" onClick={() => onResolve(a.id, false)} className="rounded-lg bg-rose-500/20 px-2.5 py-1 text-[11.5px] font-semibold text-rose-400 hover:bg-rose-500/30 cursor-pointer">
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
