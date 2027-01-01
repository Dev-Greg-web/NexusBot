import React, { useMemo, useState } from 'react';
import type { VideoStylePreset } from '../../../../../modules/motion-studio/videoStylePresets';
import type {
  GeminiBackgroundMode,
  GeminiCaptionStyle,
  GeminiPacing,
  GeminiThreeDLevel,
} from '../../utils/geminiStudioApi';
import type { MotionAspectRatio } from '../../utils/motionStudioApi';
import { renderVectorStyleScene } from './VideoStylePreviewScenes';

interface Props {
  preset: VideoStylePreset;
  aspect: MotionAspectRatio;
  pacing: GeminiPacing;
  threeDLevel: GeminiThreeDLevel;
  backgroundMode: GeminiBackgroundMode;
  captions: boolean;
  captionStyle: GeminiCaptionStyle;
  customStyle?: string;
}

const PACING_SCALE: Record<GeminiPacing, number> = {
  calm: 1.65,
  balanced: 1.0,
  viral: 0.65,
  hyper_cut: 0.42,
};

const ASPECT_CLASS: Record<MotionAspectRatio, string> = {
  '9:16': 'aspect-[9/16] max-h-[360px] w-auto mx-auto',
  '16:9': 'aspect-video w-full',
  '1:1': 'aspect-square max-h-[290px] w-auto mx-auto',
};

const STYLE_CSS = `
@keyframes nxp-float { 0%,100%{transform:translateY(0) scale(1)} 50%{transform:translateY(-7px) scale(1.03)} }
@keyframes nxp-bars { 0%,100%{transform:scaleY(.38)} 50%{transform:scaleY(1)} }
@keyframes nxp-flip { 0%,45%{background:#58CC02;color:#fff} 50%,95%{background:#fff;color:#111} 100%{background:#58CC02;color:#fff} }
@keyframes nxp-bw { 0%,48%{background:#000;color:#fff} 50%,98%{background:#fff;color:#000} 100%{background:#000;color:#fff} }
@keyframes nxp-cursor { 0%{transform:translate(8px,10px)} 45%{transform:translate(72px,-2px)} 55%{transform:translate(72px,-2px) scale(.86)} 100%{transform:translate(8px,10px)} }
@keyframes nxp-dash { 0%{stroke-dashoffset:180} 100%{stroke-dashoffset:0} }
@keyframes nxp-blink { 0%,49%{opacity:1} 50%,100%{opacity:0} }
@keyframes nxp-pan { 0%{transform:translateX(-10%) rotate(-5deg)} 50%{transform:translateX(10%) rotate(5deg)} 100%{transform:translateX(-10%) rotate(-5deg)} }
@keyframes nxp-pulse { 0%,100%{opacity:.62;transform:scale(.96)} 50%{opacity:1;transform:scale(1.05)} }
@keyframes nxp-shine { 0%{transform:translateX(-120%)} 100%{transform:translateX(140%)} }
`;

export const VideoStylePreview: React.FC<Props> = ({
  preset, aspect, pacing, threeDLevel, backgroundMode, captions, captionStyle, customStyle,
}) => {
  const [failedVideos, setFailedVideos] = useState<Set<string>>(() => new Set());
  const scale = PACING_SCALE[pacing];
  const dur = (s: number) => `${(s * scale).toFixed(2)}s`;

  const showVideo = Boolean(preset.previewVideoUrl && !failedVideos.has(preset.id));
  const stageTransform = useMemo(() => {
    if (threeDLevel === 'off') return 'none';
    if (threeDLevel === 'subtle') return 'perspective(540px) rotateX(5deg) rotateY(-7deg)';
    return 'perspective(460px) rotateX(10deg) rotateY(-12deg) scale(1.02)';
  }, [threeDLevel]);

  const bgOverride: React.CSSProperties =
    backgroundMode === 'solid_dark'
      ? { backgroundColor: '#070B14' }
      : backgroundMode === 'solid_light'
        ? { backgroundColor: '#FFFFFF' }
        : backgroundMode === 'gradient_shader'
          ? { backgroundImage: `radial-gradient(circle at 18% 18%, ${preset.swatches[1]}55, transparent 58%), radial-gradient(circle at 82% 82%, ${preset.swatches[0]}55, transparent 58%)` }
          : {};

  return (
    <div className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-[#0D1321] p-3.5 shadow-xl">
      <style>{STYLE_CSS}</style>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[13px] font-semibold tracking-tight text-slate-100">{preset.name}</span>
        <span className="shrink-0 rounded-md border border-white/[0.08] bg-[#111A2E] px-2 py-0.5 text-[11px] font-medium text-slate-300">
          {aspect} · {threeDLevel === 'off' ? '2D' : threeDLevel === 'subtle' ? '3D UI' : 'Full 3D'}
        </span>
      </div>

      <div
        className={`relative flex items-center justify-center overflow-hidden rounded-2xl border border-white/[0.1] bg-[#070B14] shadow-2xl ${ASPECT_CLASS[aspect]}`}
        style={bgOverride}
      >
        {showVideo ? (
          <video
            key={preset.previewVideoUrl}
            src={preset.previewVideoUrl}
            autoPlay
            loop
            muted
            playsInline
            onError={() => setFailedVideos((prev) => new Set(prev).add(preset.id))}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center transition-transform duration-300" style={{ transform: stageTransform }}>
            {renderVectorStyleScene(preset.id, preset.swatches, dur)}
          </div>
        )}

        {captions && (
          <div
            className={`pointer-events-none absolute inset-x-3 flex justify-center ${
              captionStyle === 'kinetic_center' ? 'top-1/2 -translate-y-1/2' : 'bottom-3'
            }`}
          >
            <span className="rounded-lg border border-white/15 bg-black/70 px-2.5 py-1 text-[11px] font-extrabold tracking-wide text-white shadow-lg backdrop-blur-sm">
              {captionStyle === 'kinetic_center' ? 'DYNAMIC CAPTIONS' : 'Przykładowe napisy .ass'}
            </span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 pt-0.5">
        <div className="flex shrink-0 items-center gap-1">
          {preset.swatches.map((hex, i) => (
            <span key={i} title={hex} className="h-3 w-3 rounded-full border border-white/25" style={{ background: hex }} />
          ))}
        </div>
        <span className="truncate text-[11.5px] text-slate-400">
          {preset.id === 'custom' && customStyle?.trim() ? customStyle.trim() : preset.tagline}
        </span>
      </div>
    </div>
  );
};
