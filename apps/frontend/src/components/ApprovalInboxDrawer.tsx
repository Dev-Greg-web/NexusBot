import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Edit3, ShieldCheck, X, XCircle } from 'lucide-react';
import { listApprovals, resolveApproval, type ApprovalRequestItem } from '../utils/approvalsApi.ts';
import { subscribeSse } from '../utils/sseClient.ts';

interface ApprovalInboxDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onPendingCountChange: (count: number) => void;
}

export const ApprovalInboxDrawer: React.FC<ApprovalInboxDrawerProps> = ({
  isOpen,
  onClose,
  onPendingCountChange,
}) => {
  const [items, setItems] = useState<ApprovalRequestItem[]>([]);
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editedText, setEditedText] = useState('');
  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await listApprovals(filter === 'pending' ? 'pending' : undefined);
      setItems(data.approvals);
      onPendingCountChange(data.pendingCount);
      setError(null);
    } catch {
      // ignore transient errors
    }
  }, [filter, onPendingCountChange]);

  useEffect(() => {
    void refresh();
  }, [refresh, isOpen]);

  useEffect(() => {
    return subscribeSse((ev) => {
      if (ev.type?.startsWith('approval.')) void refresh();
    });
  }, [refresh]);

  const handleResolve = async (item: ApprovalRequestItem, decision: 'approved' | 'rejected') => {
    let editedPayload: Record<string, unknown> | undefined;
    if (editingId === item.id && decision === 'approved') {
      try {
        const parsed = JSON.parse(editedText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setError('Edytowany JSON musi być obiektem.');
          return;
        }
        editedPayload = parsed as Record<string, unknown>;
      } catch {
        setError('Nieprawidłowy format JSON w polu edycji.');
        return;
      }
    }
    setBusyId(item.id);
    setError(null);
    try {
      await resolveApproval(item.id, decision, editedPayload, noteById[item.id]);
      setEditingId(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się zapisać decyzji.');
    } finally {
      setBusyId(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[65] flex justify-end bg-black/55 backdrop-blur-[2px]" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-md flex-col border-l border-[var(--nx-border-strong)] bg-[var(--nx-panel)] text-[var(--nx-text)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        aria-label="Centrum zatwierdzeń"
      >
        <div className="flex items-center justify-between border-b border-[var(--nx-border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4.5 w-4.5 text-amber-400" />
            <h2 className="text-sm font-semibold">Centrum zatwierdzeń</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 border-b border-[var(--nx-border)] px-4 py-2 text-xs">
          <button
            type="button"
            onClick={() => setFilter('pending')}
            className={`rounded-lg px-2.5 py-1 font-medium cursor-pointer ${filter === 'pending' ? 'bg-amber-500/20 text-amber-300' : 'text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)]'}`}
          >
            Oczekujące
          </button>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`rounded-lg px-2.5 py-1 font-medium cursor-pointer ${filter === 'all' ? 'bg-white/10 text-[var(--nx-text)]' : 'text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)]'}`}
          >
            Wszystkie
          </button>
        </div>

        {error && (
          <div className="mx-4 mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="nx-scroll flex-1 space-y-3 overflow-y-auto p-4 text-xs">
          {items.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--nx-border)] text-center text-[var(--nx-text-muted)]">
              <ShieldCheck className="mb-2 h-8 w-8 opacity-40" />
              <p className="font-medium">Brak oczekujących zatwierdzeń</p>
              <p className="mt-1 text-[11px]">Płatne akcje i kroki approval pojawią się tutaj.</p>
            </div>
          ) : (
            items.map((item) => {
              const isEditing = editingId === item.id;
              const isPending = item.status === 'pending';
              return (
                <div key={item.id} className="rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">{item.kind}</span>
                        {item.costLabel && (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">{item.costLabel}</span>
                        )}
                        {!isPending && (
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${item.status === 'approved' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'}`}>
                            {item.status}
                          </span>
                        )}
                      </div>
                      <h3 className="mt-1.5 font-semibold text-[var(--nx-text)]">{item.title}</h3>
                    </div>
                  </div>
                  <p className="mt-1 text-[11.5px] text-[var(--nx-text-secondary)]">{item.summary}</p>

                  {isPending && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditing) { setEditingId(null); }
                          else { setEditingId(item.id); setEditedText(JSON.stringify(item.payload, null, 2)); }
                        }}
                        className="mt-2.5 inline-flex items-center gap-1 rounded-md border border-[var(--nx-border)] bg-white/[0.04] px-2 py-1 text-[11px] text-[var(--nx-text-secondary)] hover:bg-white/[0.08] cursor-pointer"
                      >
                        <Edit3 className="h-3 w-3" /> {isEditing ? 'Ukryj edytor JSON' : 'Edytuj przed zatwierdzeniem'}
                      </button>

                      {isEditing && (
                        <textarea
                          rows={6}
                          value={editedText}
                          onChange={(e) => setEditedText(e.target.value)}
                          className="mt-2 w-full rounded-xl border border-amber-500/40 bg-zinc-950 p-2 font-mono text-[11px] text-amber-100 outline-none focus:border-amber-400"
                        />
                      )}

                      <input
                        value={noteById[item.id] ?? ''}
                        onChange={(e) => setNoteById((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        placeholder="Opcjonalna notatka do decyzji..."
                        className="mt-2 w-full rounded-lg border border-[var(--nx-border)] bg-[var(--nx-input)] px-2.5 py-1.5 text-[11px] outline-none"
                      />

                      <div className="mt-2.5 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => void handleResolve(item, 'rejected')}
                          className="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 px-2.5 py-1.5 font-medium text-rose-300 hover:bg-rose-500/30 disabled:opacity-50 cursor-pointer"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Odrzuć
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => void handleResolve(item, 'approved')}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Zatwierdź
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
};
