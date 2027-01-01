import React, { useEffect, useRef, useState } from 'react';
import { Download, Film, Maximize2, Pause, Play, PlayCircle, Volume2, VolumeX } from 'lucide-react';
import type { MotionProjectIR } from '../../utils/motionStudioProjectsApi';

interface Props {
  project: MotionProjectIR | null;
  videoUrl: string | null;
  downloadUrl?: string | null;
  busy: boolean;
  isCloud: boolean;
  onRenderPreview: () => void;
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getAspectClass(aspect?: string): string {
  if (aspect === '16:9') return 'aspect-video w-full max-w-3xl';
  if (aspect === '1:1') return 'aspect-square h-full max-h-[54vh]';
  return 'aspect-[9/16] h-full max-h-[54vh]';
}

export const VideoPreviewPlayer: React.FC<Props> = ({
  project, videoUrl, downloadUrl, busy, isCloud, onRenderPreview,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [mediaError, setMediaError] = useState(false);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(project?.project.durationSec ?? 0);
    setMediaError(false);
  }, [videoUrl, project?.project.durationSec]);

  if (!project) {
    return (
      <div className="flex h-full min-h-[280px] flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.12] bg-[#0D1321] p-8 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#111A2E] text-blue-400">
          <Film className="h-6 w-6" />
        </div>
        <p className="text-sm font-semibold tracking-tight text-slate-100">Wybierz projekt lub utwórz nowy</p>
        <p className="mt-1 max-w-xs text-xs text-slate-400">Wyrenderowany film MP4 pojawi się w proporcjonalnym podglądzie z pełną kontrolą transportu.</p>
      </div>
    );
  }

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => setMediaError(true));
    else v.pause();
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  };

  const seek = (val: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = val;
    setCurrentTime(val);
  };

  const openFullscreen = () => {
    const v = videoRef.current;
    if (v?.requestFullscreen) void v.requestFullscreen();
  };

  const hasPlayableVideo = Boolean(videoUrl && !mediaError);
  const aspectCls = getAspectClass(project.project.aspect);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-semibold tracking-tight text-slate-100">{project.project.title}</h3>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-slate-400">
            <span className="rounded bg-[#111A2E] px-1.5 py-0.5 font-mono text-[11px] text-blue-300">{project.project.aspect}</span>
            <span>{project.project.fps} FPS</span>
            <span>·</span>
            <span>{project.project.durationSec}s</span>
            <span>·</span>
            <span>{project.project.profile}</span>
          </div>
        </div>
        {!hasPlayableVideo && !isCloud && (
          <button
            type="button"
            onClick={onRenderPreview}
            disabled={busy}
            className="flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-emerald-500 px-3.5 py-2 text-xs font-semibold text-white shadow-lg shadow-blue-950/40 transition hover:brightness-110 disabled:opacity-50 cursor-pointer"
          >
            <PlayCircle className="h-4 w-4" /> Wyrenderuj podgląd 540p
          </button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#0D1321] p-4">
        <div className={`relative mx-auto flex items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-[#050811] shadow-2xl ${aspectCls}`}>
          {hasPlayableVideo ? (
            <video
              ref={videoRef}
              key={videoUrl}
              src={videoUrl!}
              playsInline
              onClick={togglePlay}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || project.project.durationSec)}
              onError={() => setMediaError(true)}
              className="h-full w-full cursor-pointer object-contain"
            />
          ) : (
            <div className="flex flex-col items-center justify-center px-6 py-8 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/[0.1] bg-[#111A2E] text-slate-400">
                <Film className="h-6 w-6" />
              </div>
              <p className="text-[13.5px] font-semibold text-slate-100">
                {mediaError ? 'Plik MP4 niedostępny' : 'Brak wyrenderowanego MP4'}
              </p>
              <p className="mt-1 max-w-[220px] text-xs leading-relaxed text-slate-400">
                {mediaError
                  ? 'Nie udało się odczytać wideo. Wyrenderuj świeży podgląd 540p.'
                  : 'Wyrenderuj podgląd 540p, aby odtworzyć sceny Remotion / Three.js / MapLibre.'}
              </p>
              <button
                type="button"
                onClick={onRenderPreview}
                disabled={busy || isCloud}
                className="mt-4 flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-40 cursor-pointer"
              >
                <PlayCircle className="h-4 w-4" /> Wyrenderuj podgląd 540p
              </button>
            </div>
          )}
        </div>

        {hasPlayableVideo && (
          <div className="mt-3 flex w-full max-w-2xl items-center gap-2.5 rounded-xl border border-white/[0.08] bg-[#111A2E] px-3 py-2">
            <button type="button" onClick={togglePlay} aria-label={playing ? 'Pauza' : 'Odtwórz'} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white hover:bg-blue-500 cursor-pointer">
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </button>
            <span className="shrink-0 font-mono text-[11.5px] text-slate-300">
              {fmtTime(currentTime)} / {fmtTime(duration || project.project.durationSec)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(0.1, duration || project.project.durationSec)}
              step={0.05}
              value={currentTime}
              onChange={(e) => seek(Number(e.target.value))}
              aria-label="Pozycja odtwarzania"
              className="h-1.5 min-w-0 flex-1 accent-blue-500 cursor-pointer"
            />
            <button type="button" onClick={toggleMute} aria-label={muted ? 'Włącz dźwięk' : 'Wycisz'} className="rounded-lg p-1.5 text-slate-300 hover:bg-white/[0.08] cursor-pointer">
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button type="button" onClick={openFullscreen} aria-label="Pełny ekran" className="rounded-lg p-1.5 text-slate-300 hover:bg-white/[0.08] cursor-pointer">
              <Maximize2 className="h-4 w-4" />
            </button>
            {(downloadUrl || videoUrl) && (
              <a href={downloadUrl || videoUrl!} download aria-label="Pobierz MP4" className="flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 text-[11.5px] font-medium text-emerald-300 hover:bg-emerald-500/25">
                <Download className="h-3.5 w-3.5" /> MP4
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
