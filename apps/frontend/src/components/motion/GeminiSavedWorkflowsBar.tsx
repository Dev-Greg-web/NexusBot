import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Play, RefreshCw, Trash2 } from 'lucide-react';
import {
  deleteGeminiWorkflowApi, fetchGeminiWorkflowApi, listGeminiWorkflowsApi,
  type GeminiWorkflowState, type GeminiWorkflowSummary,
} from '../../utils/geminiStudioApi';

interface Props {
  activeProjectId?: string;
  refreshKey?: number | string;
  isCloud?: boolean;
  onResume: (wf: GeminiWorkflowState) => void;
  onDeleted?: (projectId: string) => void;
}

const STEP_LABELS: Record<string, string> = {
  idle: 'Krok 0',
  awaiting_human_auth: 'Krok 0 · Logowanie/VPN',
  step_1_concept: 'Krok 1 · Promptbook.md',
  step_2_lyria_music: 'Krok 2 · Muzyka (.mp3)',
  step_3_task_render: 'Krok 3 · Render (.mp4)',
  completed: 'Gotowe',
  failed: 'Błąd',
};

export const GeminiSavedWorkflowsBar: React.FC<Props> = ({ activeProjectId, refreshKey, isCloud, onResume, onDeleted }) => {
  const [items, setItems] = useState<GeminiWorkflowSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listGeminiWorkflowsApi();
      if (res.ok) { setItems(res.workflows); setErr(null); }
      else if (res.error) setErr(res.error);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const handleResume = async (projectId: string) => {
    setBusyId(projectId);
    try {
      const res = await fetchGeminiWorkflowApi(projectId);
      if (res.ok && res.workflow) { onResume(res.workflow); setErr(null); }
      else setErr(res.error ?? 'Nie udało się wczytać procesu.');
    } finally { setBusyId(null); }
  };

  const handleDelete = async (item: GeminiWorkflowSummary) => {
    if (isCloud) return;
    if (!window.confirm(`Usunąć zapisany proces „${item.day ? `Day ${item.day} · ` : ''}${item.title.slice(0, 48)}”?`)) return;
    setBusyId(item.projectId);
    try {
      const res = await deleteGeminiWorkflowApi(item.projectId);
      if (res.ok) {
        setItems((prev) => prev.filter((x) => x.projectId !== item.projectId));
        onDeleted?.(item.projectId);
      } else setErr(res.error ?? 'Nie udało się usunąć procesu.');
    } finally { setBusyId(null); }
  };

  if (!loading && items.length === 0 && !err) return null;

  return (
    <section className="space-y-2.5 rounded-2xl border border-white/[0.1] bg-[#0D1321] p-3.5 text-slate-100">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-bold uppercase tracking-wider text-blue-300">
          Zapisane i niedokończone procesy ({items.length})
        </div>
        <button type="button" onClick={() => void load()} disabled={loading}
          className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#111A2E] px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-[#192642] cursor-pointer">
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} /> Odśwież
        </button>
      </div>

      {err && <p className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200">{err}</p>}

      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {items.map((item) => {
          const active = item.projectId === activeProjectId;
          const isErr = item.status === 'error';
          const isDone = item.status === 'completed';
          const badgeCls = isDone ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
            : isErr ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
              : 'border-blue-400/40 bg-blue-500/15 text-blue-200';
          return (
            <div key={item.projectId} className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border p-2.5 ${active ? 'border-blue-500/70 bg-blue-950/40' : 'border-white/[0.08] bg-[#111A2E]'}`}>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold ${badgeCls}`}>
                    {isDone ? <CheckCircle2 className="h-3 w-3" /> : isErr ? <AlertTriangle className="h-3 w-3" /> : null}
                    {STEP_LABELS[item.stage] ?? item.stage}
                  </span>
                  {item.day && <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-semibold text-slate-200">Day {item.day}</span>}
                  {item.hasPromptbook && <span className="rounded bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-blue-200">MD</span>}
                  {item.hasMusic && <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200">MP3</span>}
                  {item.hasVideo && <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200">MP4</span>}
                </div>
                <div className="truncate text-xs font-semibold text-white" title={item.title}>{item.title}</div>
                {item.lastError && <div className="truncate text-[10.5px] text-rose-300" title={item.lastError}>{item.lastError}</div>}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button type="button" disabled={busyId === item.projectId} onClick={() => void handleResume(item.projectId)}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-blue-500 disabled:opacity-40 cursor-pointer">
                  <Play className="h-3 w-3" /> Wznów
                </button>
                <button type="button" disabled={busyId === item.projectId || isCloud} onClick={() => void handleDelete(item)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-400/40 bg-rose-950/60 px-2.5 py-1.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-900/70 disabled:opacity-40 cursor-pointer">
                  <Trash2 className="h-3 w-3" /> Usuń
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
