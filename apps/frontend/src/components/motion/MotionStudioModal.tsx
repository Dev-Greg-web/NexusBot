import { useState } from 'react';
import { Clapperboard, Film, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import type {
  MotionAspectRatio,
  MotionDurationSec,
  MotionEffort,
  MotionFps,
  MotionGeneratePayload,
  MotionQualityProfile,
} from '../../utils/motionStudioApi';

interface Props {
  initialPrompt?: string;
  onClose: () => void;
  onSubmit: (payload: MotionGeneratePayload) => void;
}

const ASPECTS: Array<{ id: MotionAspectRatio; label: string; desc: string }> = [
  { id: '9:16', label: '9:16 Reels', desc: '1080×1920' },
  { id: '16:9', label: '16:9 Poziomy', desc: '1920×1080' },
  { id: '1:1', label: '1:1 Kwadrat', desc: '1080×1080' },
];

const DURATIONS: MotionDurationSec[] = [6, 10, 12, 15, 30];
const FPS_OPTIONS: MotionFps[] = [30, 60];
const PROFILES: Array<{ id: MotionQualityProfile; label: string; hint: string }> = [
  { id: 'preview_540p', label: 'Podgląd 540p', hint: 'Szybki' },
  { id: 'standard_1080p', label: 'Full HD 1080p', hint: 'Finalny' },
];

const MODEL_OPTIONS: Array<{ id: string; label: string; provider: string; modelId: string }> = [
  { id: 'neon', label: 'Gemini 4 Neon (domyślny)', provider: 'gemini', modelId: 'gemini-4-neon' },
  { id: 'hydrogen', label: 'Gemini 4 Hydrogen', provider: 'gemini', modelId: 'gemini-4-hydrogen' },
  { id: 'carbon', label: 'Gemini 4 Carbon', provider: 'gemini', modelId: 'gemini-4-carbon' },
  { id: 'auto', label: 'Smart Router · Auto (OpenRouter / Groq)', provider: 'gemini', modelId: 'gemini-4-neon' },
];

const EFFORT_OPTIONS: Array<{ id: MotionEffort; label: string; hint: string }> = [
  { id: 'low', label: 'Low', hint: 'Najszybszy' },
  { id: 'medium', label: 'Medium', hint: 'Zalecany' },
  { id: 'high', label: 'High', hint: 'Najdokładniejszy' },
];

export function MotionStudioModal({ initialPrompt = '', onClose, onSubmit }: Props) {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [aspectRatio, setAspectRatio] = useState<MotionAspectRatio>('9:16');
  const [durationSec, setDurationSec] = useState<MotionDurationSec>(12);
  const [fps, setFps] = useState<MotionFps>(30);
  const [profile, setProfile] = useState<MotionQualityProfile>('standard_1080p');
  const [enableSfx, setEnableSfx] = useState(true);
  const [modelKey, setModelKey] = useState('neon');
  const [effort, setEffort] = useState<MotionEffort>('medium');
  const [error, setError] = useState<string | null>(null);

  const valid = prompt.trim().length >= 3;

  const handleGenerate = () => {
    if (!valid) {
      setError('Opisz film w minimum 3 znakach.');
      return;
    }
    const chosen = MODEL_OPTIONS.find((m) => m.id === modelKey) ?? MODEL_OPTIONS[0];
    const payload: MotionGeneratePayload = {
      prompt: prompt.trim(),
      aspectRatio,
      durationSec,
      fps,
      profile,
      enableSfx,
      provider: chosen.provider,
      modelId: chosen.modelId,
      effort,
      maxVisionIterations: 3,
    };
    onSubmit(payload);
    onClose();
  };

  const lblCls = 'mb-1.5 block text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400';
  const inputCls = 'w-full rounded-xl border border-white/[0.1] bg-[#0D0D10] px-3 py-2 text-[12.5px] text-zinc-100 outline-none focus:border-[#3B82F6]/60';

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
      <div
        role="dialog"
        aria-label="NEXUS Motion Studio"
        className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#141417] text-zinc-100 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-blue-400/30 bg-blue-500/15 text-blue-300">
              <Clapperboard className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-[14px] font-semibold leading-tight">NEXUS Motion Studio</h3>
              <p className="text-[10.5px] text-zinc-400">Cinematic Scene IR (JSON) + MapLibre 3D + Motion Blur + SFX → MP4</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij"
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="nx-scroll flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div>
            <label className={lblCls}>Opisz film / pomysł *</label>
            <textarea
              rows={4}
              value={prompt}
              onChange={(e) => { setPrompt(e.target.value); if (error) setError(null); }}
              placeholder="Np. Dynamiczna rolka produktowa: ciemne tło z niebieską poświatą, szklana karta 3D z klikającym kursorem, animowany pasek postępu 0%→100% i mocny finałowy napis."
              className={inputCls}
            />
          </div>

          <div>
            <label className={lblCls}>Format</label>
            <div className="grid grid-cols-3 gap-2">
              {ASPECTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setAspectRatio(a.id)}
                  className={`flex flex-col items-center rounded-xl border px-2 py-2 text-center transition cursor-pointer ${
                    aspectRatio === a.id
                      ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-blue-200'
                      : 'border-white/[0.08] bg-[#1B1B20] text-zinc-300 hover:border-white/[0.18]'
                  }`}
                >
                  <Film className="mb-1 h-3.5 w-3.5" />
                  <span className="text-[11.5px] font-semibold">{a.label}</span>
                  <span className="text-[9.5px] text-zinc-400">{a.desc}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className={lblCls}>Długość</label>
              <div className="grid grid-cols-5 gap-1">
                {DURATIONS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDurationSec(d)}
                    className={`rounded-lg border py-1.5 text-[11.5px] font-semibold cursor-pointer ${
                      durationSec === d
                        ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-blue-200'
                        : 'border-white/[0.08] bg-[#1B1B20] text-zinc-300 hover:bg-white/[0.08]'
                    }`}
                  >
                    {d}s
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className={lblCls}>FPS</label>
              <div className="grid grid-cols-2 gap-1">
                {FPS_OPTIONS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFps(f)}
                    className={`rounded-lg border py-1.5 text-[11.5px] font-semibold cursor-pointer ${
                      fps === f
                        ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-blue-200'
                        : 'border-white/[0.08] bg-[#1B1B20] text-zinc-300 hover:bg-white/[0.08]'
                    }`}
                  >
                    {f} fps
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className={lblCls}>Dźwięki SFX</label>
              <button
                type="button"
                onClick={() => setEnableSfx((v) => !v)}
                className={`flex w-full items-center justify-center gap-1.5 rounded-lg border py-1.5 text-[11.5px] font-semibold cursor-pointer ${
                  enableSfx
                    ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                    : 'border-white/[0.08] bg-[#1B1B20] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {enableSfx ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                {enableSfx ? 'Tak (FFmpeg)' : 'Nie'}
              </button>
            </div>
          </div>

          <div>
            <label className={lblCls}>Profil jakości</label>
            <div className="grid grid-cols-2 gap-2">
              {PROFILES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setProfile(p.id)}
                  className={`flex items-center justify-center gap-2 rounded-lg border py-1.5 text-[11.5px] font-semibold cursor-pointer ${
                    profile === p.id
                      ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-blue-200'
                      : 'border-white/[0.08] bg-[#1B1B20] text-zinc-300 hover:bg-white/[0.08]'
                  }`}
                >
                  <span>{p.label}</span>
                  <span className="text-[9.5px] font-normal text-zinc-400">{p.hint}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={lblCls}>Model</label>
              <select value={modelKey} onChange={(e) => setModelKey(e.target.value)} className={inputCls}>
                {MODEL_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className={lblCls}>Poziom myślenia (Effort)</label>
              <div className="grid grid-cols-3 gap-1">
                {EFFORT_OPTIONS.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => setEffort(e.id)}
                    title={e.hint}
                    className={`rounded-lg border py-1.5 text-[11.5px] font-semibold cursor-pointer ${
                      effort === e.id
                        ? 'border-[#3B82F6] bg-[#3B82F6]/15 text-blue-200'
                        : 'border-white/[0.08] bg-[#1B1B20] text-zinc-300 hover:bg-white/[0.08]'
                    }`}
                  >
                    {e.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {error && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">
              {error}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] px-5 py-3">
          <span className="text-[10.5px] text-zinc-500">AI Director (Scene IR) → Remotion → FFmpeg SFX</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/[0.1] px-3.5 py-1.5 text-[12px] text-zinc-300 hover:bg-white/[0.06] cursor-pointer"
            >
              Anuluj
            </button>
            <button
              type="button"
              disabled={!valid}
              onClick={handleGenerate}
              className="flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-4 py-1.5 text-[12px] font-semibold text-white hover:bg-blue-500 disabled:opacity-45 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Generuj film
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
