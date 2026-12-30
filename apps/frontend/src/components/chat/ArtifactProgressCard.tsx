import { Clock, FolderOpen, Loader2, RotateCcw, Sparkles } from 'lucide-react';
import type { ChatMessage } from '../../types/ai';
import { getStatusBadgeMeta } from '../../utils/statusBadges';

const STEP_LABELS: Array<{ key: string; label: string }> = [
  { key: 'ai_writing', label: 'Piszę treść' },
  { key: 'charts', label: 'Wykresy' },
  { key: 'rendering', label: 'Składam plik' },
  { key: 'verifying', label: 'Weryfikacja' },
];

interface ArtifactProgressCardProps {
  message: ChatMessage;
  onReopenArtifactConfig?: (messageId: string) => void;
}

export function ArtifactProgressCard({ message: msg, onReopenArtifactConfig }: ArtifactProgressCardProps) {
  const isArtifactDone = Boolean(msg.artifactConfig && msg.status === 'completed');
  const isArtifactErr = Boolean(msg.artifactConfig && (msg.status === 'error' || msg.error));
  const show =
    msg.role === 'assistant' &&
    (msg.status === 'awaiting_user' || msg.status === 'cancelled' || isArtifactDone || isArtifactErr || (msg.artifactConfig && msg.status === 'running'));
  if (!show) return null;

  const badge = getStatusBadgeMeta(isArtifactErr ? 'error' : msg.status);
  const progress = msg.artifactProgress;
  const curIdx = progress
    ? STEP_LABELS.findIndex((s) => s.key === (progress.phase === 'done' ? 'verifying' : progress.phase))
    : -1;

  return (
    <div className="mb-1.5 flex w-full max-w-[520px] flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${badge.className}`}>
          {msg.status === 'awaiting_user' ? <Clock className="h-3 w-3" /> : msg.status === 'running' ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
          {badge.label}
        </span>
        {isArtifactDone && (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('nexus:open-media', { detail: {} }))}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
          >
            <FolderOpen className="h-3 w-3" /> Otwórz plik
          </button>
        )}
        {msg.artifactConfig && onReopenArtifactConfig && (msg.artifactActionState === 'cancelled' || msg.artifactActionState === 'pending' || isArtifactErr) && (
          <button
            type="button"
            onClick={() => onReopenArtifactConfig(msg.id)}
            className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/[0.04] px-2 py-0.5 text-[10.5px] font-medium text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
          >
            {isArtifactErr ? <RotateCcw className="h-3 w-3 text-amber-300" /> : <Sparkles className="h-3 w-3 text-blue-300" />}
            {isArtifactErr ? 'Ponów' : msg.artifactActionState === 'cancelled' ? 'Otwórz konfigurację ponownie' : 'Otwórz konfigurację'}
          </button>
        )}
      </div>

      {msg.status === 'running' && progress && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-2.5">
          <div className="flex items-center gap-2 text-[11.5px] font-medium text-blue-200">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            <span className="truncate">{progress.detail}</span>
          </div>
          <div className="mt-2 grid grid-cols-4 gap-1.5">
            {STEP_LABELS.map((step, idx) => {
              const done = progress.phase === 'done' || (curIdx >= 0 && idx < curIdx);
              const curr = progress.phase !== 'done' && idx === curIdx;
              return (
                <div key={step.key} className="space-y-1">
                  <div className={`h-1.5 rounded-full transition-all ${done ? 'bg-emerald-400' : curr ? 'animate-pulse bg-blue-400' : 'bg-white/10'}`} />
                  <p className="truncate text-[9.5px] text-zinc-400">{step.label}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
