import { ClipboardList, Folder, Layout, ListChecks, Microscope, ShieldCheck, Sliders, Users, X } from 'lucide-react';

export type ResponseTone = 'default' | 'ultra-short' | 'beginner' | 'senior' | 'critic';

export const TONE_LABELS: Record<ResponseTone, string> = {
  default: 'Domyślny',
  'ultra-short': 'Ultra-krótko',
  beginner: 'Początkujący',
  senior: 'Senior Architekt',
  critic: 'Krytyk',
};

export interface ComposerChipsBarProps {
  canvasMode: boolean;
  deepResearch: boolean;
  planFirst: boolean;
  factCheck: boolean;
  tone: ResponseTone;
  clipboardText: string | null;
  workingDir: string | null;
  secondBot: { id: string; name: string } | null;
  activeTools: string[];
  activeSkills: string[];
  onClearCanvas: () => void;
  onClearDeepResearch: () => void;
  onClearPlanFirst: () => void;
  onClearFactCheck: () => void;
  onClearTone: () => void;
  onClearClipboard: () => void;
  onClearWorkingDir: () => void;
  onClearSecondBot: () => void;
}

const chipCls = 'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium transition-colors cursor-pointer';

export function ComposerChipsBar(p: ComposerChipsBarProps) {
  const hasAny =
    p.canvasMode ||
    p.deepResearch ||
    p.planFirst ||
    p.factCheck ||
    p.tone !== 'default' ||
    Boolean(p.clipboardText) ||
    Boolean(p.workingDir) ||
    Boolean(p.secondBot) ||
    p.activeTools.length > 0 ||
    p.activeSkills.length > 0;
  if (!hasAny) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2.5">
      {p.canvasMode && (
        <button type="button" onClick={p.onClearCanvas} className={`${chipCls} border-cyan-400/35 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25`}>
          <Layout className="h-3 w-3" />Canvas<X className="h-2.5 w-2.5 opacity-80" />
        </button>
      )}
      {p.deepResearch && (
        <button type="button" onClick={p.onClearDeepResearch} className={`${chipCls} border-[#3B82F6]/35 bg-[#3B82F6]/15 text-blue-200 hover:bg-[#3B82F6]/25`}>
          <Microscope className="h-3 w-3" />Deep Research<X className="h-2.5 w-2.5 opacity-80" />
        </button>
      )}
      {p.planFirst && (
        <button type="button" onClick={p.onClearPlanFirst} className={`${chipCls} border-amber-400/35 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25`}>
          <ListChecks className="h-3 w-3" />Plan-First<X className="h-2.5 w-2.5 opacity-80" />
        </button>
      )}
      {p.factCheck && (
        <button type="button" onClick={p.onClearFactCheck} className={`${chipCls} border-emerald-400/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25`}>
          <ShieldCheck className="h-3 w-3" />Fact-Check<X className="h-2.5 w-2.5 opacity-80" />
        </button>
      )}
      {p.tone !== 'default' && (
        <button type="button" onClick={p.onClearTone} className={`${chipCls} border-violet-400/35 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25`}>
          <Sliders className="h-3 w-3" />{TONE_LABELS[p.tone]}<X className="h-2.5 w-2.5 opacity-80" />
        </button>
      )}
      {p.clipboardText && (
        <button type="button" onClick={p.onClearClipboard} className={`${chipCls} border-white/[0.12] bg-[#1B1B20] text-zinc-200 hover:bg-white/[0.1]`}>
          <ClipboardList className="h-3 w-3 text-sky-400" />Schowek · {p.clipboardText.length} znaków<X className="h-2.5 w-2.5 opacity-80" />
        </button>
      )}
      {p.workingDir && (
        <button type="button" onClick={p.onClearWorkingDir} className={`${chipCls} border-white/[0.12] bg-[#1B1B20] text-zinc-200 hover:bg-white/[0.1]`}>
          <Folder className="h-3 w-3 text-amber-400" /><span className="max-w-[160px] truncate">{p.workingDir}</span><X className="h-2.5 w-2.5 opacity-80" />
        </button>
      )}
      {p.secondBot && (
        <button type="button" onClick={p.onClearSecondBot} className={`${chipCls} border-indigo-400/35 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/25`}>
          <Users className="h-3 w-3" />+ {p.secondBot.name}<X className="h-2.5 w-2.5 opacity-80" />
        </button>
      )}
      {p.activeTools.map((t) => (
        <span key={`t-${t}`} className="rounded-md border border-cyan-400/25 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-cyan-300">@{t}</span>
      ))}
      {p.activeSkills.map((s) => (
        <span key={`s-${s}`} className="rounded-md border border-violet-400/25 bg-violet-500/10 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-violet-300">/{s}</span>
      ))}
    </div>
  );
}
