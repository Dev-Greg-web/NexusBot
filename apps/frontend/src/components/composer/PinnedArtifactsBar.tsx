import React from 'react';
import { Pin, X } from 'lucide-react';
import type { PinnedArtifact } from '../../hooks/usePinnedArtifacts.ts';

interface PinnedArtifactsBarProps {
  items: PinnedArtifact[];
  onUnpin: (id: string) => void;
}

export const PinnedArtifactsBar: React.FC<PinnedArtifactsBarProps> = ({ items, onUnpin }) => {
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2.5">
      {items.map((item) => (
        <span
          key={item.id}
          title={item.path || item.previewText || item.title}
          className="inline-flex max-w-[220px] items-center gap-1 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[10.5px] font-medium text-amber-200"
        >
          <Pin className="h-2.5 w-2.5 shrink-0 text-amber-300" />
          <span className="truncate">{item.title}</span>
          <button
            type="button"
            aria-label={`Odepnij ${item.title}`}
            onClick={() => onUnpin(item.id)}
            className="ml-0.5 rounded p-0.5 text-amber-300/70 hover:bg-amber-500/20 hover:text-amber-100 cursor-pointer"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      ))}
    </div>
  );
};
