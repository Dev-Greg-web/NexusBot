import { RefreshCw } from 'lucide-react';
import type { ComputerUseLog } from '../../utils/computerUseApi';

export function ComputerUseLogsTab(props: {
  logs: ComputerUseLog[];
  onRefresh: () => void;
  onClear: () => void;
}) {
  const { logs, onRefresh, onClear } = props;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold text-[var(--nx-text)]">Activity Log</h3>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={onRefresh} className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[11.5px] text-[var(--nx-text-secondary)] cursor-pointer">
            <RefreshCw className="h-3 w-3" /> Refresh
          </button>
          <button type="button" onClick={onClear} className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-[11.5px] text-rose-400 cursor-pointer">
            Clear
          </button>
        </div>
      </div>
      {logs.length === 0 ? (
        <p className="py-8 text-center text-[12.5px] text-[var(--nx-text-muted)]">No Computer Use activity recorded yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--nx-border)]">
          <table className="w-full text-left text-[11.5px]">
            <thead className="border-b border-[var(--nx-border)] bg-[var(--nx-surface)]/70 text-[var(--nx-text-muted)]">
              <tr>
                <th className="px-3 py-2 font-medium">Time</th>
                <th className="px-3 py-2 font-medium">Agent</th>
                <th className="px-3 py-2 font-medium">Task</th>
                <th className="px-3 py-2 font-medium">Tool</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--nx-border)]">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="whitespace-nowrap px-3 py-2 text-[var(--nx-text-muted)]">{new Date(l.createdAt).toLocaleTimeString()}</td>
                  <td className="px-3 py-2 text-[var(--nx-text)]">{l.agentName}</td>
                  <td className="px-3 py-2 font-mono text-[10.5px] text-[var(--nx-text-muted)]">{l.taskId ?? '—'}</td>
                  <td className="px-3 py-2 font-mono text-cyan-300">{l.toolName}</td>
                  <td className="px-3 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${l.status === 'verified' ? 'bg-emerald-500/15 text-emerald-400' : l.status === 'executed' ? 'bg-cyan-500/15 text-cyan-300' : l.status === 'blocked' ? 'bg-amber-500/15 text-amber-400' : 'bg-rose-500/15 text-rose-400'}`}>
                      {l.status}
                    </span>
                  </td>
                  <td className="max-w-xs truncate px-3 py-2 text-[var(--nx-text-muted)]">{l.error || l.resultSummary || l.actionSummary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
