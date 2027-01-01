import { useEffect, useRef, useState } from 'react';
import { Layers, Loader2, MessageSquarePlus } from 'lucide-react';

interface ContextMeterProps {
  estimatedTokens: number;
  contextWindow: number;
  autoCompactEnabled: boolean;
  isCompacting: boolean;
  warning?: string | null;
  onCompactNow: () => void;
  onNewChat?: () => void;
}

export function ContextMeter({
  estimatedTokens,
  contextWindow,
  autoCompactEnabled,
  isCompacting,
  warning,
  onCompactNow,
  onNewChat,
}: ContextMeterProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const safeWindow = Math.max(1, contextWindow);
  const pct = Math.min(100, Math.round((estimatedTokens / safeWindow) * 100));
  const strokeColor = pct >= 85 ? '#F43F5E' : pct >= 70 ? '#F59E0B' : '#10B981';
  const radius = 9;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (pct / 100) * circumference;

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={`Kontekst AI: ${pct}% (${estimatedTokens} / ${safeWindow} tokenów)`}
        aria-label={`Wskaźnik kontekstu AI: ${pct}%`}
        aria-expanded={open}
        className="flex min-h-[40px] min-w-[40px] md:min-h-0 md:min-w-0 md:h-9 md:w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-[#1B1B20] transition-colors hover:border-white/[0.18] cursor-pointer"
      >
        {isCompacting ? (
          <Loader2 className="h-4 w-4 animate-spin text-[#60A5FA]" />
        ) : (
          <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r={radius} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="2.6" />
            <circle
              cx="12"
              cy="12"
              r={radius}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2.6"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
              transform="rotate(-90 12 12)"
            />
          </svg>
        )}
      </button>

      {open && (
        <div className="absolute bottom-11 right-0 z-40 w-64 rounded-2xl border border-white/15 bg-[#0B1120] p-3.5 text-[12px] text-zinc-100 shadow-2xl shadow-black/60">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-zinc-100">Kontekst rozmowy</span>
            <span className="font-mono text-[11px] font-semibold" style={{ color: strokeColor }}>
              {pct}%
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{ width: `${Math.max(2, pct)}%`, backgroundColor: strokeColor }}
            />
          </div>
          <p className="mt-1.5 font-mono text-[11px] text-zinc-400">
            ~{estimatedTokens.toLocaleString('pl-PL')} / {safeWindow.toLocaleString('pl-PL')} tok.
          </p>
          <p className="mt-1 text-[11px] text-zinc-400">
            Auto-kompakcja:{' '}
            <strong className={autoCompactEnabled ? 'text-[#34D399]' : 'text-zinc-300'}>
              {autoCompactEnabled ? 'Wł.' : 'Wył.'}
            </strong>
          </p>

          {warning && (
            <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
              {warning}
            </p>
          )}

          <div className="mt-3 flex flex-col gap-1.5">
            <button
              type="button"
              disabled={isCompacting}
              onClick={() => {
                setOpen(false);
                onCompactNow();
              }}
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-2.5 text-[11.5px] font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-45 cursor-pointer"
            >
              <Layers className="h-3.5 w-3.5" />
              {isCompacting ? 'Kompaktuję…' : 'Skompaktuj teraz'}
            </button>
            {onNewChat && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onNewChat();
                }}
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 text-[11.5px] font-medium text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                Nowy czat
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
