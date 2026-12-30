import React from 'react';
import { AlignHorizontalJustifyCenter, Copy, Lock, Trash2 } from 'lucide-react';

interface SelectionBulkBarProps {
  count: number;
  onDuplicate: () => void;
  onAlign: () => void;
  onLockToggle: () => void;
  onDelete: () => void;
}

export const SelectionBulkBar: React.FC<SelectionBulkBarProps> = ({
  count,
  onDuplicate,
  onAlign,
  onLockToggle,
  onDelete,
}) => {
  if (count < 2) return null;
  const btnCls =
    'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-zinc-200 transition hover:bg-white/10 hover:text-white cursor-pointer';

  return (
    <div
      data-no-drag="true"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute bottom-16 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-2xl border border-blue-500/35 bg-[#121218]/95 px-2.5 py-1.5 shadow-2xl backdrop-blur-xl"
    >
      <span className="mr-1 rounded-lg bg-blue-500/20 px-2 py-0.5 text-[11px] font-semibold text-blue-300">
        Zaznaczono {count}
      </span>
      <button type="button" onClick={onDuplicate} className={btnCls}>
        <Copy className="h-3.5 w-3.5" /> Duplikuj ({count})
      </button>
      <button type="button" onClick={onAlign} className={btnCls}>
        <AlignHorizontalJustifyCenter className="h-3.5 w-3.5" /> Wyrównaj
      </button>
      <button type="button" onClick={onLockToggle} className={btnCls}>
        <Lock className="h-3.5 w-3.5" /> Zablokuj
      </button>
      <button
        type="button"
        onClick={onDelete}
        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/20 hover:text-rose-200 cursor-pointer"
      >
        <Trash2 className="h-3.5 w-3.5" /> Usuń ({count})
      </button>
    </div>
  );
};
