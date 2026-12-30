import React, { useEffect } from 'react';
import { Loader2, Sparkles, X } from 'lucide-react';

interface WorkflowAiBarProps {
  value: string;
  busy: boolean;
  onChange: (val: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}

export const WorkflowAiBar: React.FC<WorkflowAiBarProps> = ({
  value, busy, onChange, onSubmit, onClose,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      data-no-drag="true"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute bottom-[72px] left-1/2 z-30 flex w-[min(560px,92vw)] -translate-x-1/2 items-center gap-2 rounded-2xl border border-[#3B82F6]/35 bg-[#101014]/95 px-3 py-2 text-xs shadow-[0_16px_48px_rgba(0,0,0,0.65)] backdrop-blur-xl"
    >
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500/25 to-blue-500/25 text-blue-300">
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
      </span>
      <input
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && value.trim() && !busy) onSubmit();
        }}
        placeholder="Opisz zmianę dla workflow-architect… (Enter uruchamia, Esc zamyka)"
        className="min-w-0 flex-1 bg-transparent text-[12.5px] text-zinc-100 placeholder:text-zinc-500 outline-none"
      />
      <button
        type="button"
        disabled={busy || !value.trim()}
        onClick={onSubmit}
        className="shrink-0 rounded-lg bg-[#3B82F6] px-3 py-1.5 font-medium text-white transition hover:bg-blue-500 disabled:opacity-40 cursor-pointer"
      >
        {busy ? 'Myślę…' : 'Zastosuj'}
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label="Zamknij AI Builder"
        className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100 cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
