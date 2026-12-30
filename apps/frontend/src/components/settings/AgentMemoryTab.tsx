import { useCallback, useEffect, useState } from 'react';
import { subscribeSse } from '../../utils/sseClient';
import { Brain, Check, ChevronDown, ChevronRight, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  addMemoryEntryApi,
  clearMemoryApi,
  deleteMemoryEntryApi,
  fetchMemoryApi,
  setMemoryEnabledApi,
  updateMemoryEntryApi,
  type MemoryEntry,
  type MemoryState,
} from '../../utils/memoryApi';

const EMPTY_STATE: MemoryState = { enabled: true, entries: [], totalChars: 0, maxChars: 4000 };

export function AgentMemoryTab() {
  const [state, setState] = useState<MemoryState>(EMPTY_STATE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [showPreview, setShowPreview] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setState(await fetchMemoryApi());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Agent Memory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const unsubscribe = subscribeSse((data) => {
      if (data.type === 'memory.updated') void load();
    });
    return () => unsubscribe();
  }, [load]);

  const runAction = async (fn: () => Promise<MemoryState>) => {
    setError(null);
    try {
      setState(await fn());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Memory update failed.');
    }
  };

  const handleAdd = async () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    setDraft('');
    await runAction(() => addMemoryEntryApi(trimmed));
  };

  const handleSaveEdit = async (id: string) => {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    setEditingId(null);
    await runAction(() => updateMemoryEntryApi(id, { content: trimmed }));
  };

  const pct = Math.min(100, Math.round((state.totalChars / Math.max(1, state.maxChars)) * 100));
  const barTone = pct > 90 ? 'bg-rose-400' : pct > 70 ? 'bg-amber-400' : 'bg-cyan-400';
  const activeLines = state.entries.filter((e) => e.enabled).map((e) => `- ${e.content}`);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-cyan-500/10 text-cyan-300">
            <Brain className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-[13.5px] font-semibold text-[var(--nx-text)]">Shared Agent Memory</h3>
            <p className="text-[12px] text-[var(--nx-text-muted)]">
              Automatically injected into every model and bot prompt across Gemini, OpenRouter, and AntiGravity.
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={state.enabled}
          onClick={() => void runAction(() => setMemoryEnabledApi(!state.enabled))}
          className={`inline-flex h-7 items-center gap-2 rounded-full border px-2.5 text-[11.5px] font-medium transition-colors cursor-pointer ${
            state.enabled
              ? 'border-cyan-400/40 bg-cyan-500/15 text-cyan-300'
              : 'border-white/10 bg-[var(--nx-surface)] text-[var(--nx-text-muted)]'
          }`}
        >
          <span className={`h-2 w-2 rounded-full ${state.enabled ? 'bg-cyan-400' : 'bg-zinc-500'}`} />
          {state.enabled ? 'Enabled' : 'Paused'}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-300">
          {error}
        </div>
      )}

      <div className="rounded-xl border border-white/10 bg-[var(--nx-surface)] p-3">
        <div className="flex items-center justify-between text-[11.5px]">
          <span className="text-[var(--nx-text-secondary)]">Active context usage</span>
          <span className="font-mono text-[var(--nx-text-muted)]">
            {state.totalChars} / {state.maxChars} chars ({pct}%)
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
          <div className={`h-full rounded-full transition-all ${barTone}`} style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="space-y-2 rounded-xl border border-white/10 bg-[var(--nx-surface)] p-3">
        <textarea
          rows={2}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void handleAdd();
            }
          }}
          placeholder="Add a fact, preference, stack, or rule (e.g. 'Reply concisely in Polish, use TypeScript')…"
          className="w-full resize-none rounded-lg border border-white/10 bg-[var(--nx-bg)] px-3 py-2 text-[13px] text-[var(--nx-text)] placeholder:text-[var(--nx-text-muted)] outline-none focus:border-cyan-400/50"
        />
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-[var(--nx-text-muted)]">Ctrl+Enter to save</span>
          <button
            type="button"
            disabled={!draft.trim()}
            onClick={() => void handleAdd()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--nx-primary-bg)] px-3 text-[12px] font-medium text-[var(--nx-primary-fg)] hover:bg-[var(--nx-primary-hover)] disabled:opacity-40 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Memory
          </button>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-medium text-[var(--nx-text-secondary)]">
            Entries ({state.entries.length})
          </span>
          {state.entries.length > 0 && (
            <button
              type="button"
              onClick={() => void runAction(() => clearMemoryApi())}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 text-[11.5px] font-medium text-rose-300 hover:bg-rose-500/20 cursor-pointer"
            >
              <Trash2 className="h-3 w-3" />
              Clear All
            </button>
          )}
        </div>

        {loading ? (
          <p className="py-6 text-center text-[12.5px] text-[var(--nx-text-muted)]">Loading memory…</p>
        ) : state.entries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 py-6 text-center text-[12.5px] text-[var(--nx-text-muted)]">
            No memory entries yet. Add preferences above to share them with all agents.
          </div>
        ) : (
          <div className="space-y-1.5">
            {state.entries.map((entry: MemoryEntry) => (
              <div
                key={entry.id}
                className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-[var(--nx-surface)] p-2.5"
              >
                <button
                  type="button"
                  onClick={() => void runAction(() => updateMemoryEntryApi(entry.id, { enabled: !entry.enabled }))}
                  title={entry.enabled ? 'Disable entry' : 'Enable entry'}
                  className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full cursor-pointer ${
                    entry.enabled ? 'bg-cyan-400' : 'bg-zinc-600'
                  }`}
                />
                {editingId === entry.id ? (
                  <div className="flex flex-1 flex-col gap-1.5">
                    <textarea
                      rows={2}
                      autoFocus
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      className="w-full resize-none rounded-lg border border-cyan-400/50 bg-[var(--nx-bg)] px-2.5 py-1.5 text-[12.5px] text-[var(--nx-text)] outline-none"
                    />
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] text-[var(--nx-text-muted)] hover:bg-white/5 cursor-pointer"
                      >
                        <X className="h-3 w-3" /> Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveEdit(entry.id)}
                        className="inline-flex h-6 items-center gap-1 rounded bg-cyan-500/20 px-2 text-[11px] font-medium text-cyan-300 hover:bg-cyan-500/30 cursor-pointer"
                      >
                        <Check className="h-3 w-3" /> Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p
                      className={`min-w-0 flex-1 whitespace-pre-wrap text-[12.5px] leading-relaxed ${
                        entry.enabled ? 'text-[var(--nx-text)]' : 'text-[var(--nx-text-muted)] line-through'
                      }`}
                    >
                      {entry.content}
                    </p>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(entry.id);
                          setEditDraft(entry.content);
                        }}
                        aria-label="Edit memory entry"
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--nx-text-muted)] hover:bg-white/5 hover:text-[var(--nx-text)] cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void runAction(() => deleteMemoryEntryApi(entry.id))}
                        aria-label="Delete memory entry"
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--nx-text-muted)] hover:bg-rose-500/10 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-white/10 bg-[var(--nx-bg)]/40">
        <button
          type="button"
          onClick={() => setShowPreview((v) => !v)}
          className="flex w-full items-center gap-1.5 px-3 py-2 text-[11.5px] font-medium text-[var(--nx-text-secondary)] cursor-pointer"
        >
          {showPreview ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          System prompt preview
        </button>
        {showPreview && (
          <pre className="nx-scroll max-h-40 overflow-y-auto border-t border-white/[0.06] px-3 py-2 font-mono text-[11px] leading-relaxed text-[var(--nx-text-muted)] whitespace-pre-wrap">
            {!state.enabled || activeLines.length === 0
              ? '(inactive — nothing injected)'
              : `## SHARED AGENT MEMORY (identical across all bots & models)\n${activeLines.join('\n')}`}
          </pre>
        )}
      </div>
    </div>
  );
}
