import { useState } from 'react';
import { ChevronDown, ChevronUp, Layers } from 'lucide-react';
import type { CompactionCheckpoint } from '../../utils/compactionApi';

interface CompactionDividerProps {
  checkpoint: CompactionCheckpoint;
}

export function CompactionDivider({ checkpoint }: CompactionDividerProps) {
  const [expanded, setExpanded] = useState(false);
  const saved = Math.max(0, checkpoint.tokensBefore - checkpoint.tokensAfter);

  return (
    <div className="my-1.5 w-full">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2.5 text-[11px] text-zinc-400 transition-colors hover:text-zinc-200 cursor-pointer"
      >
        <span className="h-px flex-1 bg-white/[0.08]" />
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#2563EB]/30 bg-[#0B1120] px-2.5 py-0.5 font-medium">
          <Layers className="h-3 w-3 text-[#60A5FA]" />
          <span>Kontekst skompaktowany (zaoszczędzono ~{saved} tokenów)</span>
          {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </span>
        <span className="h-px flex-1 bg-white/[0.08]" />
      </button>

      {expanded && (
        <div className="mt-2 rounded-xl border border-white/[0.08] bg-[#0B1120]/90 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-zinc-300">
          <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#60A5FA]">
            Streszczenie wcześniejszej rozmowy
          </p>
          <p className="whitespace-pre-wrap break-words">{checkpoint.summary}</p>
        </div>
      )}
    </div>
  );
}
