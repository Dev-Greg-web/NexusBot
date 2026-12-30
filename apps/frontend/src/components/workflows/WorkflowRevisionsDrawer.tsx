import React, { useCallback, useEffect, useState } from 'react';
import { History, RotateCcw, X } from 'lucide-react';
import {
  listWorkflowRevisions,
  restoreWorkflowRevision,
  type WorkflowRevisionItem,
} from '../../utils/workflowsApi.ts';

interface WorkflowRevisionsDrawerProps {
  isOpen: boolean;
  workflowId?: string;
  onClose: () => void;
  onRestored: (workflow: { nodes: Array<Record<string, unknown>>; connections?: Array<Record<string, unknown>>; edges?: Array<Record<string, unknown>> }) => void;
}

export const WorkflowRevisionsDrawer: React.FC<WorkflowRevisionsDrawerProps> = ({
  isOpen,
  workflowId,
  onClose,
  onRestored,
}) => {
  const [revisions, setRevisions] = useState<WorkflowRevisionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyVersion, setBusyVersion] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!workflowId) { setRevisions([]); return; }
    setLoading(true);
    setError(null);
    try {
      const list = await listWorkflowRevisions(workflowId);
      setRevisions(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się pobrać historii.');
    } finally {
      setLoading(false);
    }
  }, [workflowId]);

  useEffect(() => {
    if (isOpen) void load();
  }, [isOpen, load]);

  const handleRestore = async (version: number) => {
    if (!workflowId) return;
    setBusyVersion(version);
    setError(null);
    try {
      const res = await restoreWorkflowRevision(workflowId, version);
      if (res.workflow) {
        onRestored({
          nodes: (res.workflow.nodes ?? []) as Array<Record<string, unknown>>,
          connections: (res.workflow.connections ?? []) as Array<Record<string, unknown>>,
        });
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się przywrócić wersji.');
    } finally {
      setBusyVersion(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[65] flex justify-end bg-black/55 backdrop-blur-[2px]" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-sm flex-col border-l border-white/15 bg-[#101016] text-zinc-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        aria-label="Historia wersji workflow"
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-indigo-400" />
            <h3 className="text-sm font-semibold">Historia wersji</h3>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="mx-4 mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="nx-scroll flex-1 space-y-2.5 overflow-y-auto p-4 text-xs">
          {!workflowId ? (
            <p className="py-8 text-center text-zinc-500">Zapisz workflow, aby śledzić historię wersji.</p>
          ) : loading ? (
            <p className="py-8 text-center text-zinc-500">Ładowanie historii...</p>
          ) : revisions.length === 0 ? (
            <p className="py-8 text-center text-zinc-500">Brak zapisanych rewizji.</p>
          ) : (
            revisions.map((rev, idx) => {
              const d = rev.diffSummary;
              return (
                <div key={rev.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-300">
                        v{rev.version}
                      </span>
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-300">
                        {rev.createdBy}
                      </span>
                    </div>
                    <span className="text-[10px] text-zinc-500">
                      {new Date(rev.createdAt).toLocaleString()}
                    </span>
                  </div>

                  <p className="mt-1.5 text-[11px] text-zinc-300">{rev.summary}</p>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1 font-mono text-[10px]">
                      {d.added > 0 && <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-emerald-300">+{d.added}</span>}
                      {d.updated > 0 && <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">~{d.updated}</span>}
                      {d.removed > 0 && <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-rose-300">-{d.removed}</span>}
                    </div>
                    {idx > 0 && (
                      <button
                        type="button"
                        disabled={busyVersion === rev.version}
                        onClick={() => void handleRestore(rev.version)}
                        className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1 text-[11px] font-medium text-zinc-100 hover:bg-indigo-600 disabled:opacity-50 cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" /> Przywróć
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
};
