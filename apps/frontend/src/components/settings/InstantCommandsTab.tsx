import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, Play, Plus, Sparkles, Trash2, Zap } from 'lucide-react';
import {
  deleteInstantCommandApi,
  fetchIndexedAppsApi,
  fetchInstantCommandsApi,
  runInstantCommandApi,
  saveInstantCommandApi,
  type CommandRunResult,
  type CustomInstantCommand,
  type IndexedAppItem,
  type InstantCommandStep,
} from '../../utils/instantCommandsApi';
import { pickWindowsFolderApi } from '../../utils/systemDialogApi';
import { AppCatalogPanel } from './AppCatalogPanel';

const STEP_LABELS: Record<InstantCommandStep['type'], string> = {
  create_folders: 'Utwórz foldery',
  open_app: 'Otwórz aplikację',
  close_app: 'Zamknij aplikację',
  focus_window: 'Przełącz okno',
  open_url: 'Otwórz stronę',
  open_folder: 'Otwórz folder',
  run_workflow: 'Uruchom Workflow',
};

interface DraftState {
  id?: string;
  name: string;
  enabled: boolean;
  triggersText: string;
  spokenReply: string;
  steps: InstantCommandStep[];
}

function emptyDraft(): DraftState {
  return {
    name: '',
    enabled: true,
    triggersText: '',
    spokenReply: 'Gotowe.',
    steps: [{ type: 'open_app', appQueryOrPath: 'DaVinci Resolve' }],
  };
}

function videoTemplateDraft(): DraftState {
  return {
    name: 'Przygotuj projekt pod montaż',
    enabled: true,
    triggersText: 'przygotuj projekt pod montaż\nprzygotuj davinci resolve pod montaż',
    spokenReply: 'Gotowe, struktura folderów utworzona i DaVinci Resolve otwarte.',
    steps: [
      {
        type: 'create_folders',
        baseDir: '',
        folderNameTemplate: 'Projekt_{{YYYY-MM-DD}}',
        subfolders: ['Footage', 'Audio', 'Exports', 'Project'],
      },
      { type: 'open_app', appQueryOrPath: 'DaVinci Resolve' },
    ],
  };
}

export function InstantCommandsTab() {
  const [commands, setCommands] = useState<CustomInstantCommand[]>([]);
  const [apps, setApps] = useState<IndexedAppItem[]>([]);
  const [supported, setSupported] = useState(true);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [runResult, setRunResult] = useState<Record<string, CommandRunResult>>({});
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetchInstantCommandsApi();
    setSupported(res.supported);
    setCommands(res.commands);
    if (res.supported) {
      setApps(await fetchIndexedAppsApi());
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async () => {
    if (!draft) return;
    const triggers = draft.triggersText.split('\n').map((s) => s.trim()).filter(Boolean);
    const res = await saveInstantCommandApi({
      id: draft.id,
      name: draft.name.trim(),
      enabled: draft.enabled,
      triggers,
      spokenReply: draft.spokenReply.trim() || 'Gotowe.',
      steps: draft.steps,
    });
    if (!res.ok) {
      setStatusMsg(res.error || 'Nie udało się zapisać komendy.');
      return;
    }
    setStatusMsg('Zapisano komendę głosową.');
    setDraft(null);
    await load();
  };

  const handleToggle = async (cmd: CustomInstantCommand) => {
    await saveInstantCommandApi({ ...cmd, enabled: !cmd.enabled });
    await load();
  };

  const handleDelete = async (id: string) => {
    await deleteInstantCommandApi(id);
    await load();
  };

  const handleRun = async (id: string) => {
    setBusyId(id);
    const res = await runInstantCommandApi(id);
    setRunResult((prev) => ({ ...prev, [id]: res }));
    setBusyId(null);
  };

  const updateStep = (idx: number, next: InstantCommandStep) => {
    if (!draft) return;
    setDraft({ ...draft, steps: draft.steps.map((s, i) => (i === idx ? next : s)) });
  };

  const pickDirForStep = async (idx: number, field: 'baseDir' | 'path') => {
    const res = await pickWindowsFolderApi();
    if (!res.ok || !res.path || !draft) return;
    const cur = draft.steps[idx];
    if (field === 'baseDir' && cur.type === 'create_folders') updateStep(idx, { ...cur, baseDir: res.path });
    if (field === 'path' && cur.type === 'open_folder') updateStep(idx, { ...cur, path: res.path });
  };

  const addStep = (type: InstantCommandStep['type']) => {
    if (!draft) return;
    const created: InstantCommandStep =
      type === 'create_folders'
        ? { type, baseDir: '', folderNameTemplate: 'Projekt_{{YYYY-MM-DD}}', subfolders: ['Footage', 'Audio', 'Exports'] }
        : type === 'open_app'
          ? { type, appQueryOrPath: '' }
          : type === 'close_app'
            ? { type, appQuery: '' }
            : type === 'focus_window'
              ? { type, windowQuery: '' }
              : type === 'open_url'
                ? { type, url: 'https://' }
                : type === 'open_folder'
                  ? { type, path: '' }
                  : { type, workflowId: '' };
    setDraft({ ...draft, steps: [...draft.steps, created] });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-[14px] font-semibold text-zinc-100">
            <Zap className="h-4 w-4 text-emerald-400" />
            Własne komendy głosowe (0 LLM)
          </h3>
          <p className="mt-0.5 text-[12px] text-zinc-400">
            Natychmiastowe makra Win32 / folderów / Chrome — wykonywane lokalnie w milisekundach.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setDraft(videoTemplateDraft())} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-[12px] font-medium text-emerald-300 hover:bg-emerald-500/20 cursor-pointer">
            <Sparkles className="h-3.5 w-3.5" />
            + Dodaj z przykładu: Przygotuj projekt pod montaż
          </button>
          <button type="button" onClick={() => setDraft(emptyDraft())} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-[12px] font-medium text-white hover:bg-[#1D4ED8] cursor-pointer">
            <Plus className="h-3.5 w-3.5" />
            Nowa komenda
          </button>
        </div>
      </div>

      {!supported && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[12px] text-amber-300">
          Tryb chmurowy (Cloud): sterowanie lokalnymi aplikacjami i folderami Windows jest niedostępne (zwraca 503).
        </div>
      )}

      <AppCatalogPanel supported={supported} />

      {statusMsg && <div className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-[12px] text-zinc-200">{statusMsg}</div>}

      <datalist id="nexus-startup-apps">
        {apps.map((a) => <option key={`${a.source}-${a.target}`} value={a.name} />)}
      </datalist>

      {draft && (
        <div className="space-y-3 rounded-xl border border-white/10 bg-[#141926] p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[12px] text-zinc-300">
              Nazwa komendy
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="np. Przygotuj projekt pod montaż" className="mt-1 w-full rounded-lg border border-white/10 bg-[#0B1120] px-3 py-1.5 text-[12.5px] text-white" />
            </label>
            <label className="block text-[12px] text-zinc-300">
              Odpowiedź głosowa (Edge Neural TTS)
              <input value={draft.spokenReply} onChange={(e) => setDraft({ ...draft, spokenReply: e.target.value })} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0B1120] px-3 py-1.5 text-[12.5px] text-white" />
            </label>
          </div>
          <label className="block text-[12px] text-zinc-300">
            Frazy-wyzwalacze (jedna na linię, odporne na polskie znaki i błędy STT)
            <textarea rows={2} value={draft.triggersText} onChange={(e) => setDraft({ ...draft, triggersText: e.target.value })} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0B1120] px-3 py-1.5 text-[12.5px] text-white" />
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-zinc-300">Kroki ({draft.steps.length})</span>
              <select defaultValue="" onChange={(e) => { if (e.target.value) { addStep(e.target.value as InstantCommandStep['type']); e.target.value = ''; } }} className="rounded-lg border border-white/10 bg-[#0B1120] px-2 py-1 text-[11.5px] text-zinc-200">
                <option value="">+ Dodaj krok…</option>
                {(Object.keys(STEP_LABELS) as InstantCommandStep['type'][]).map((k) => <option key={k} value={k}>{STEP_LABELS[k]}</option>)}
              </select>
            </div>
            {draft.steps.map((step, idx) => (
              <div key={idx} className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-[#0B1120] p-2.5 text-[12px]">
                <span className="rounded bg-blue-500/20 px-2 py-0.5 text-[11px] text-blue-300">{STEP_LABELS[step.type]}</span>
                {step.type === 'create_folders' && (
                  <>
                    <input value={step.baseDir} onChange={(e) => updateStep(idx, { ...step, baseDir: e.target.value })} placeholder="Folder bazowy" className="min-w-[160px] flex-1 rounded border border-white/10 bg-black/30 px-2 py-1 text-white" />
                    <button type="button" onClick={() => void pickDirForStep(idx, 'baseDir')} className="inline-flex items-center gap-1 rounded border border-white/15 px-2 py-1 text-[11px] text-zinc-200 hover:bg-white/10 cursor-pointer"><FolderOpen className="h-3 w-3" />Wybierz</button>
                    <input value={step.folderNameTemplate ?? ''} onChange={(e) => updateStep(idx, { ...step, folderNameTemplate: e.target.value })} placeholder="Projekt_{{YYYY-MM-DD}}" className="w-40 rounded border border-white/10 bg-black/30 px-2 py-1 text-white" />
                    <input value={step.subfolders.join(', ')} onChange={(e) => updateStep(idx, { ...step, subfolders: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} placeholder="Footage, Audio, Exports" className="w-full rounded border border-white/10 bg-black/30 px-2 py-1 text-white" />
                  </>
                )}
                {step.type === 'open_app' && <input list="nexus-startup-apps" value={step.appQueryOrPath} onChange={(e) => updateStep(idx, { ...step, appQueryOrPath: e.target.value })} placeholder="Nazwa lub ścieżka .exe/.lnk" className="flex-1 rounded border border-white/10 bg-black/30 px-2 py-1 text-white" />}
                {step.type === 'close_app' && <input list="nexus-startup-apps" value={step.appQuery} onChange={(e) => updateStep(idx, { ...step, appQuery: e.target.value })} placeholder="Nazwa okna/aplikacji" className="flex-1 rounded border border-white/10 bg-black/30 px-2 py-1 text-white" />}
                {step.type === 'focus_window' && <input list="nexus-startup-apps" value={step.windowQuery} onChange={(e) => updateStep(idx, { ...step, windowQuery: e.target.value })} placeholder="Tytuł okna" className="flex-1 rounded border border-white/10 bg-black/30 px-2 py-1 text-white" />}
                {step.type === 'open_url' && <input value={step.url} onChange={(e) => updateStep(idx, { ...step, url: e.target.value })} placeholder="https://..." className="flex-1 rounded border border-white/10 bg-black/30 px-2 py-1 text-white" />}
                {step.type === 'open_folder' && (
                  <>
                    <input value={step.path} onChange={(e) => updateStep(idx, { ...step, path: e.target.value })} placeholder="Ścieżka folderu" className="flex-1 rounded border border-white/10 bg-black/30 px-2 py-1 text-white" />
                    <button type="button" onClick={() => void pickDirForStep(idx, 'path')} className="inline-flex items-center gap-1 rounded border border-white/15 px-2 py-1 text-[11px] text-zinc-200 hover:bg-white/10 cursor-pointer"><FolderOpen className="h-3 w-3" />Wybierz</button>
                  </>
                )}
                {step.type === 'run_workflow' && <input value={step.workflowId} onChange={(e) => updateStep(idx, { ...step, workflowId: e.target.value })} placeholder="ID lub nazwa workflow" className="flex-1 rounded border border-white/10 bg-black/30 px-2 py-1 text-white" />}
                <button type="button" onClick={() => setDraft({ ...draft, steps: draft.steps.filter((_, i) => i !== idx) })} className="text-zinc-500 hover:text-red-400 cursor-pointer" aria-label="Usuń krok"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDraft(null)} className="rounded-lg border border-white/10 px-3 py-1.5 text-[12px] text-zinc-300 hover:bg-white/5 cursor-pointer">Anuluj</button>
            <button type="button" onClick={() => void handleSave()} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-emerald-500 cursor-pointer">Zapisz komendę</button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        {commands.length === 0 && !draft && (
          <div className="rounded-xl border border-dashed border-white/10 p-5 text-center text-[12.5px] text-zinc-400">
            Brak własnych komend głosowych. Dodaj nową albo użyj przykładu „Przygotuj projekt pod montaż”.
          </div>
        )}
        {commands.map((cmd) => {
          const res = runResult[cmd.id];
          return (
            <div key={cmd.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium text-zinc-100">{cmd.name}</span>
                    <button type="button" onClick={() => void handleToggle(cmd)} className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium cursor-pointer ${cmd.enabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-zinc-700/50 text-zinc-400'}`}>
                      {cmd.enabled ? 'Wł.' : 'Wył.'}
                    </button>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {cmd.triggers.map((t) => <span key={t} className="rounded bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300">„{t}”</span>)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button type="button" disabled={busyId === cmd.id} onClick={() => void handleRun(cmd.id)} className="inline-flex h-7 items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-[11.5px] text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer">
                    <Play className="h-3 w-3" />
                    Testuj teraz
                  </button>
                  <button type="button" onClick={() => setDraft({ id: cmd.id, name: cmd.name, enabled: cmd.enabled, triggersText: cmd.triggers.join('\n'), spokenReply: cmd.spokenReply, steps: cmd.steps })} className="rounded-lg border border-white/10 px-2 py-1 text-[11.5px] text-zinc-300 hover:bg-white/5 cursor-pointer">Edytuj</button>
                  <button type="button" onClick={() => void handleDelete(cmd.id)} className="rounded-lg border border-white/10 p-1 text-zinc-400 hover:text-red-400 cursor-pointer" aria-label="Usuń"><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
              </div>
              {res && (
                <div className={`mt-2 rounded-lg border px-2.5 py-1.5 text-[11.5px] ${res.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-red-500/30 bg-red-500/10 text-red-200'}`}>
                  {res.spokenReply} <span className="opacity-75">({res.durationMs} ms)</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
