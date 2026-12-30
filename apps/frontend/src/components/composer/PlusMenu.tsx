import { useState } from 'react';
import {
  CalendarClock, Check, Clapperboard, ClipboardList, Folder, Layout, ListChecks,
  Microscope, Paperclip, ShieldCheck, Sliders, Sparkles, Users,
} from 'lucide-react';
import type { Bot } from '../../types/bot';
import { pickWindowsFolderApi } from '../../utils/systemDialogApi';
import { TONE_LABELS, type ResponseTone } from './ComposerChipsBar';

interface PlusMenuProps {
  canvasMode: boolean;
  deepResearch: boolean;
  planFirst: boolean;
  factCheck: boolean;
  tone: ResponseTone;
  workingDir: string | null;
  defaultWorkspaceDir?: string | null;
  bots: Bot[];
  currentBotId: string;
  secondBotId: string | null;
  onAddFiles: () => void;
  onToggleCanvas: () => void;
  onToggleDeepResearch: () => void;
  onTogglePlanFirst: () => void;
  onToggleFactCheck: () => void;
  onChangeTone: (tone: ResponseTone) => void;
  onPasteClipboard: () => void;
  onSetWorkingDir: (dir: string | null) => void;
  onSelectSecondBot: (bot: { id: string; name: string } | null) => void;
  onScheduleTask: () => void;
  onOpenArtifactGenerator?: () => void;
  onOpenMotionStudio?: () => void;
}

const TONES: ResponseTone[] = ['default', 'ultra-short', 'beginner', 'senior', 'critic'];

export function PlusMenu(p: PlusMenuProps) {
  const [sub, setSub] = useState<'none' | 'tone' | 'dir' | 'bot'>('none');
  const [dirInput, setDirInput] = useState(p.workingDir ?? p.defaultWorkspaceDir ?? '');
  const [pickingDir, setPickingDir] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);
  const otherBots = p.bots.filter((b) => b.id !== p.currentBotId);

  const handleBrowseFolder = async () => {
    setPickingDir(true);
    setDirError(null);
    try {
      const res = await pickWindowsFolderApi(dirInput || p.workingDir || p.defaultWorkspaceDir || undefined);
      if (res.ok && res.path) {
        setDirInput(res.path);
        p.onSetWorkingDir(res.path);
        setSub('none');
      } else if (!res.cancelled) {
        setDirError(res.error || 'Nie udało się otworzyć Eksploratora Windows.');
      }
    } catch (err) {
      setDirError(err instanceof Error ? err.message : 'Błąd podczas otwierania Eksploratora.');
    } finally {
      setPickingDir(false);
    }
  };

  const rowCls = (active?: boolean) =>
    `flex min-h-[40px] sm:min-h-0 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 sm:py-1.5 text-left text-[12.5px] sm:text-[12px] font-medium transition-colors cursor-pointer ${
      active
        ? 'bg-[#3B82F6]/15 text-blue-200'
        : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white'
    }`;

  return (
    <div
      role="menu"
      aria-label="Opcje wiadomości"
      className="no-scrollbar absolute bottom-full left-0 z-50 mb-2 max-h-[68dvh] w-[min(18rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-white/[0.08] bg-[#141417] p-1.5 shadow-2xl shadow-black/70"
    >
      <p className="px-2.5 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Tryby</p>
      <button type="button" role="menuitem" onClick={p.onToggleCanvas} className={rowCls(p.canvasMode)}>
        <Layout className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
        <span className="flex-1 truncate">Canvas (Podgląd na żywo)</span>
        {p.canvasMode && <Check className="h-3.5 w-3.5 shrink-0 text-cyan-300" />}
      </button>
      <button type="button" role="menuitem" onClick={p.onToggleDeepResearch} className={rowCls(p.deepResearch)}>
        <Microscope className="h-3.5 w-3.5 shrink-0 text-[#3B82F6]" />
        <span className="flex-1 truncate">Deep Research</span>
        {p.deepResearch && <Check className="h-3.5 w-3.5 shrink-0 text-blue-300" />}
      </button>
      <button type="button" role="menuitem" onClick={p.onTogglePlanFirst} className={rowCls(p.planFirst)}>
        <ListChecks className="h-3.5 w-3.5 shrink-0 text-amber-400" />
        <span className="flex-1 truncate">Plan-First</span>
        {p.planFirst && <Check className="h-3.5 w-3.5 shrink-0 text-amber-300" />}
      </button>
      <button type="button" role="menuitem" onClick={p.onToggleFactCheck} className={rowCls(p.factCheck)}>
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
        <span className="flex-1 truncate">Tryb Fact-Check</span>
        {p.factCheck && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" />}
      </button>
      <button type="button" role="menuitem" onClick={() => setSub((s) => (s === 'tone' ? 'none' : 'tone'))} className={rowCls(p.tone !== 'default')}>
        <Sliders className="h-3.5 w-3.5 shrink-0 text-violet-400" />
        <span className="flex-1 truncate">Ton: {TONE_LABELS[p.tone]}</span>
      </button>
      {sub === 'tone' && (
        <div className="my-1 flex flex-wrap gap-1 px-2">
          {TONES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => { p.onChangeTone(t); setSub('none'); }}
              className={`rounded-md border px-2 py-0.5 text-[10.5px] font-medium cursor-pointer ${
                p.tone === t
                  ? 'border-[#3B82F6]/50 bg-[#3B82F6]/20 text-blue-200'
                  : 'border-white/[0.08] bg-[#1B1B20] text-zinc-300 hover:bg-white/[0.08]'
              }`}
            >
              {TONE_LABELS[t]}
            </button>
          ))}
        </div>
      )}

      <div className="my-1 border-t border-white/[0.08]" />
      <p className="px-2.5 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Kontekst</p>
      <button type="button" role="menuitem" onClick={p.onAddFiles} className={rowCls()}>
        <Paperclip className="h-3.5 w-3.5 shrink-0 text-sky-400" />
        <span className="truncate">Dodaj pliki z komputera</span>
      </button>
      <button type="button" role="menuitem" onClick={p.onPasteClipboard} className={rowCls()}>
        <ClipboardList className="h-3.5 w-3.5 shrink-0 text-sky-400" />
        <span className="truncate">Wklej ze schowka jako chip</span>
      </button>
      <button type="button" role="menuitem" onClick={() => setSub((s) => (s === 'dir' ? 'none' : 'dir'))} className={rowCls(Boolean(p.workingDir))}>
        <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400" />
        <span className="flex-1 truncate">Wskaż folder roboczy</span>
      </button>
      {sub === 'dir' && (
        <div className="my-1 space-y-1.5 px-2">
          <button
            type="button"
            disabled={pickingDir}
            onClick={() => void handleBrowseFolder()}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-amber-400/35 bg-amber-500/15 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-50 cursor-pointer"
          >
            <Folder className="h-3.5 w-3.5" /> {pickingDir ? 'Otwieranie Eksploratora…' : 'Przeglądaj w Eksploratorze…'}
          </button>
          {dirError && <p className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-200">{dirError}</p>}
          <div className="flex items-center gap-1">
            <input
              autoFocus
              value={dirInput}
              onChange={(e) => setDirInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  p.onSetWorkingDir(dirInput.trim() || null);
                  setSub('none');
                }
              }}
              placeholder="Lub wklej ścieżkę..."
              className="min-w-0 flex-1 rounded-md border border-white/[0.1] bg-[#0A0A0C] px-2 py-1 text-[11px] text-zinc-100 outline-none focus:border-[#3B82F6]/60"
            />
            <button
              type="button"
              onClick={() => { p.onSetWorkingDir(dirInput.trim() || null); setSub('none'); }}
              className="rounded-md bg-[#3B82F6] px-2 py-1 text-[10.5px] font-medium text-white cursor-pointer"
            >
              OK
            </button>
          </div>
        </div>
      )}

      <div className="my-1 border-t border-white/[0.08]" />
      <p className="px-2.5 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Akcje</p>
      <button type="button" role="menuitem" onClick={() => setSub((s) => (s === 'bot' ? 'none' : 'bot'))} className={rowCls(Boolean(p.secondBotId))}>
        <Users className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
        <span className="flex-1 truncate">Zapytaj dwóch botów naraz</span>
      </button>
      {sub === 'bot' && (
        <div className="nx-scroll my-1 max-h-36 space-y-0.5 overflow-y-auto px-1">
          {otherBots.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => {
                p.onSelectSecondBot(p.secondBotId === b.id ? null : { id: b.id, name: b.name });
                setSub('none');
              }}
              className={rowCls(p.secondBotId === b.id)}
            >
              <span className="truncate">{b.name}</span>
              {p.secondBotId === b.id && <Check className="ml-auto h-3 w-3 text-indigo-300" />}
            </button>
          ))}
        </div>
      )}
      <button type="button" role="menuitem" onClick={p.onScheduleTask} className={rowCls()}>
        <CalendarClock className="h-3.5 w-3.5 shrink-0 text-rose-400" />
        <span className="truncate">Zaplanuj jako zadanie</span>
      </button>
      {p.onOpenArtifactGenerator && (
        <button type="button" role="menuitem" onClick={p.onOpenArtifactGenerator} className={rowCls()}>
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-blue-400" />
          <span className="truncate">Generuj artefakt</span>
        </button>
      )}
      {p.onOpenMotionStudio && (
        <button type="button" role="menuitem" onClick={p.onOpenMotionStudio} className={rowCls()}>
          <Clapperboard className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
          <span className="truncate">Motion Studio</span>
        </button>
      )}
    </div>
  );
}
