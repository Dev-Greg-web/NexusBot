import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';

export interface NodeSelectOption {
  value: string;
  label: string;
  subtitle?: string;
  swatch?: string;
  badge?: string;
}

interface NodeSelectProps {
  value: string;
  options: NodeSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  compact?: boolean;
}

export const NodeSelect: React.FC<NodeSelectProps> = ({
  value,
  options,
  onChange,
  placeholder = 'Wybierz...',
  disabled = false,
  className = '',
  compact = false,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const selected = options.find((o) => o.value === value);
  const showFilter = options.length > 7;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.subtitle ?? '').toLowerCase().includes(q) ||
        o.value.toLowerCase().includes(q),
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <div
      ref={wrapRef}
      data-no-drag="true"
      onMouseDown={stop}
      onPointerDown={stop}
      onClick={stop}
      className={`relative ${className}`}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-2 rounded-xl bg-white/[0.045] text-left text-zinc-100 transition hover:bg-white/[0.08] disabled:opacity-50 cursor-pointer ${
          compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-2 text-[12px]'
        } ${open ? 'ring-1 ring-[#3B82F6]/60 bg-white/[0.075]' : ''}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {selected?.swatch && (
            <span className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/25" style={{ backgroundColor: selected.swatch }} />
          )}
          <span className={`truncate ${selected ? 'text-zinc-100' : 'text-zinc-400'}`}>
            {selected ? selected.label : placeholder}
          </span>
        </span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform ${open ? 'rotate-180 text-zinc-200' : ''}`} />
      </button>

      {open && (
        <div
          onWheel={stop}
          className="absolute left-0 right-0 top-full z-50 mt-1.5 min-w-[180px] overflow-hidden rounded-xl border border-white/[0.12] bg-[#14151B]/98 p-1 shadow-[0_16px_40px_rgba(0,0,0,0.7)] backdrop-blur-xl"
        >
          {showFilter && (
            <div className="relative mb-1 px-1 pt-0.5">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3 w-3 text-zinc-500" />
              <input
                autoFocus
                spellCheck={false}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filtruj..."
                className="w-full rounded-lg bg-white/[0.05] py-1 pl-7 pr-2 text-[11px] text-zinc-100 placeholder:text-zinc-500 outline-none focus:ring-1 focus:ring-blue-500/50"
              />
            </div>
          )}
          <div className="nx-scroll max-h-52 overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="px-2.5 py-2 text-[11px] text-zinc-500">Brak opcji</p>
            ) : (
              filtered.map((opt) => {
                const isSel = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => { onChange(opt.value); setOpen(false); setQuery(''); }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] transition cursor-pointer ${
                      isSel ? 'bg-blue-500/20 text-blue-200' : 'text-zinc-200 hover:bg-white/[0.07]'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {opt.swatch && (
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/25" style={{ backgroundColor: opt.swatch }} />
                      )}
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate font-medium">{opt.label}</span>
                        {opt.subtitle && <span className="truncate text-[10px] text-zinc-400">{opt.subtitle}</span>}
                      </span>
                    </span>
                    {isSel ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                    ) : opt.badge ? (
                      <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[9.5px] text-zinc-400">{opt.badge}</span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
