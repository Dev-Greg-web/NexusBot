import { AlertTriangle, CheckCircle2, Clapperboard, Download, Loader2, X } from 'lucide-react';
import {
  MOTION_PIPELINE_ORDER,
  MOTION_STAGE_LABELS,
  type MotionJobSnapshot,
} from '../../utils/motionStudioApi';

interface Props {
  job: MotionJobSnapshot;
  onCancel?: () => void;
  onDismiss?: () => void;
}

function getStageIndex(stage: MotionJobSnapshot['stage']): number {
  if (stage === 'fixing_scene') return MOTION_PIPELINE_ORDER.indexOf('vision_audit');
  return MOTION_PIPELINE_ORDER.indexOf(stage);
}

export function MotionStudioProgressBar({ job, onCancel, onDismiss }: Props) {
  const isDone = job.stage === 'done';
  const isFailed = job.stage === 'failed';
  const activeIdx = getStageIndex(job.stage);
  const progressPct = isDone
    ? 100
    : isFailed
      ? 100
      : Math.max(8, Math.round(((Math.max(0, activeIdx) + 0.5) / MOTION_PIPELINE_ORDER.length) * 100));

  const toneCls = isDone
    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-100'
    : isFailed
      ? 'border-rose-500/35 bg-rose-500/10 text-rose-100'
      : 'border-blue-500/30 bg-blue-500/10 text-blue-100';

  const barCls = isDone ? 'bg-emerald-400' : isFailed ? 'bg-rose-400' : 'bg-[#3B82F6]';

  return (
    <div className={`mb-2 rounded-xl border px-3 py-2 text-[11.5px] ${toneCls}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {isDone ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          ) : isFailed ? (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
          ) : (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-400" />
          )}
          <Clapperboard className="h-3.5 w-3.5 shrink-0 opacity-80" />
          <span className="font-semibold">{MOTION_STAGE_LABELS[job.stage]}</span>
          {job.visionIteration > 0 && !isDone && !isFailed && (
            <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium">
              Vision {job.visionIteration}/{job.maxVisionIterations}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isDone && job.result?.downloadUrl && (
            <a
              href={job.result.downloadUrl}
              download
              className="inline-flex items-center gap-1 rounded-md border border-emerald-400/40 bg-emerald-500/20 px-2 py-0.5 text-[10.5px] font-medium text-emerald-100 hover:bg-emerald-500/30"
            >
              <Download className="h-3 w-3" /> Pobierz MP4
            </a>
          )}
          {!isDone && !isFailed && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-md px-2 py-0.5 text-[10.5px] text-zinc-200 hover:bg-white/10 cursor-pointer"
            >
              Przerwij
            </button>
          )}
          {(isDone || isFailed) && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Zamknij status Motion Studio"
              className="rounded p-0.5 opacity-75 hover:bg-white/10 hover:opacity-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[10.5px] opacity-85">
        <p className="min-w-0 truncate">{job.detail}</p>
        <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 font-mono text-[9.5px] font-medium">
          {isDone ? 'Wygenerowano' : 'Model'}: {job.result?.modelId || job.modelId}
          {job.result?.stylePreset ? ` · ${job.result.stylePreset}` : ''}
          {job.result?.profile ? ` · ${job.result.profile === 'preview_540p' ? '540p' : '1080p'}` : ''}
        </span>
      </div>

      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/35">
        <div className={`h-full rounded-full transition-all duration-300 ${barCls}`} style={{ width: `${progressPct}%` }} />
      </div>
    </div>
  );
}
