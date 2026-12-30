import React from 'react';

export interface WorkflowChangePreviewProps {
  addedCount: number;
  updatedCount: number;
  removedCount: number;
  warnings?: string[];
  onAccept: () => void;
  onReject: () => void;
}

export const WorkflowChangePreview: React.FC<WorkflowChangePreviewProps> = ({
  addedCount,
  updatedCount,
  removedCount,
  warnings = [],
  onAccept,
  onReject,
}) => {
  const hasChanges = addedCount > 0 || updatedCount > 0 || removedCount > 0 || warnings.length > 0;
  if (!hasChanges) return null;

  return (
    <div className="mx-3 mt-3 rounded-xl border border-indigo-500/40 bg-[#14141b] p-3 text-xs text-zinc-200 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 font-medium">
          <span className="text-emerald-300">🟢 Dodano {addedCount} węzłów</span>
          <span className="text-amber-300">🟡 Zaktualizowano {updatedCount} węzłów</span>
          <span className="text-rose-300">🔴 Usunięto {removedCount} węzłów</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onReject}
            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-white/10 cursor-pointer"
          >
            Odrzuć zmiany
          </button>
          <button
            type="button"
            onClick={onAccept}
            className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-500 cursor-pointer"
          >
            Zatwierdź zmiany
          </button>
        </div>
      </div>

      {warnings.length > 0 && (
        <ul className="mt-2 space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-200">
          {warnings.map((w, idx) => (
            <li key={idx}>⚠️ {w}</li>
          ))}
        </ul>
      )}
    </div>
  );
};
