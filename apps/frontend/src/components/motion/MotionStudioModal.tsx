import { useState } from 'react';
import { Clapperboard, Film, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import {
  startGeminiWebWorkflowApi,
  type GeminiStudioConfig,
  type GeminiWorkflowState,
  type StudioEngineMode,
} from '../../utils/geminiStudioApi';
import type {
  MotionAspectRatio,
  MotionDurationSec,
  MotionEffort,
  MotionFps,
  MotionGeneratePayload,
  MotionQualityProfile,
} from '../../utils/motionStudioApi';
import { GeminiWebStudioForm } from './GeminiWebStudioForm';
import { GeminiWebWorkflowRunner } from './GeminiWebWorkflowRunner';

interface Props {
  initialPrompt?: string;
  onClose: () => void;
  onSubmit: (payload: MotionGeneratePayload) => void;
  onStartGeminiWeb?: (config: GeminiStudioConfig) => void;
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

export function MotionStudioModal({ initialPrompt = '', onClose, onSubmit, onStartGeminiWeb }: Props) {
  const [engineMode, setEngineMode] = useState<StudioEngineMode>('local_remotion');
  const [prompt, setPrompt] = useState(initialPrompt);
  const [aspectRatio, setAspectRatio] = useState<MotionAspectRatio>('9:16');
  const [durationSec, setDurationSec] = useState<MotionDurationSec>(12);
  const [fps, setFps] = useState<MotionFps>(30);
  const [profile, setProfile] = useState<MotionQualityProfile>('standard_1080p');
  const [enableSfx, setEnableSfx] = useState(true);
  const [modelKey, setModelKey] = useState('neon');
  const [effort, setEffort] = useState<MotionEffort>('medium');
  const [error, setError] = useState<string | null>(null);
  const [busyGemini, setBusyGemini] = useState(false);
  const [isCloud, setIsCloud] = useState(false);
  const [inlineWorkflow, setInlineWorkflow] = useState<GeminiWorkflowState | null>(null);

  const valid = prompt.trim().length >= 3;

  const handleGenerate = () => {
    if (!valid) { setError('Opisz film w minimum 3 znakach.'); return; }
    const chosen = MODEL_OPTIONS.find((m) => m.id === modelKey) ?? MODEL_OPTIONS[0];
    onSubmit({
      prompt: prompt.trim(), aspectRatio, durationSec, fps, profile, enableSfx,
      provider: chosen.provider, modelId: chosen.modelId, effort, maxVisionIterations: 3,
    });
    onClose();
  };

  const handleGeminiStart = async (cfg: GeminiStudioConfig) => {
    if (onStartGeminiWeb) { onStartGeminiWeb(cfg); return; }
    setBusyGemini(true); setError(null);
    try {
      const res = await startGeminiWebWorkflowApi(cfg);
      if (res.status === 'unavailable_in_cloud') { setIsCloud(true); return; }
      if (res.ok && res.workflow) setInlineWorkflow(res.workflow);
      else setError(res.error ?? 'Nie udało się uruchomić Gemini Pro Web.');
    } finally { setBusyGemini(false); }
  };

  const lblCls = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-400';
  const inputCls = 'w-full rounded-xl border border-white/[0.1] bg-[#070B14] px-3 py-2 text-[13px] text-slate-100 outline-none focus:border-blue-500/60';

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div role="dialog" aria-label="NEXUS Video Studio" className={`nx-studio-root flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0D1321] shadow-2xl ${engineMode === 'gemini_web_pro' ? 'max-w-5xl' : 'max-w-xl'}`}>
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-blue-500/35 bg-gradient-to-br from-blue-600/20 to-emerald-500/20 text-blue-300">
              <Clapperboard className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-[14.5px] font-semibold tracking-tight text-slate-100">NEXUS Video Studio</h3>
              <p className="text-[11px] text-slate-400">
                {engineMode === 'local_remotion' ? 'Cinematic Scene IR + Remotion + SFX → MP4' : 'Gemini Pro Web · Task + Lyria 3.5 · 0 zł API'}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Zamknij" className="rounded-xl p-1.5 text-slate-400 hover:bg-white/[0.08] hover:text-white cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-white/[0.08] px-5 py-2.5">
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#070B14] p-1 text-xs">
            <button type="button" onClick={() => setEngineMode('local_remotion')} className={`rounded-lg py-1.5 font-semibold transition cursor-pointer ${engineMode === 'local_remotion' ? 'bg-blue-600 text-white shadow' : 'text-slate-400 hover:text-slate-200'}`}>
              Lokalny Remotion
            </button>
            <button type="button" onClick={() => setEngineMode('gemini_web_pro')} className={`rounded-lg py-1.5 font-semibold transition cursor-pointer ${engineMode === 'gemini_web_pro' ? 'bg-gradient-to-r from-blue-600 to-emerald-500 text-white shadow' : 'text-slate-400 hover:text-slate-200'}`}>
              Gemini Pro Web (0 zł API)
            </button>
          </div>
        </div>

        <div className="nx-studio-scroll flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {engineMode === 'gemini_web_pro' ? (
            <>
              {isCloud && <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">Tryb Gemini Pro Web wymaga lokalnej aplikacji NEXUS (Windows).</div>}
              {inlineWorkflow ? (
                <GeminiWebWorkflowRunner workflow={inlineWorkflow} onUpdate={setInlineWorkflow} />
              ) : (
                <GeminiWebStudioForm busy={busyGemini} isCloud={isCloud} initialTopic={prompt} onStart={(cfg) => void handleGeminiStart(cfg)} />
              )}
              {error && <p className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</p>}
            </>
          ) : (
            <>
              <div>
                <label className={lblCls}>Opisz film / pomysł *</label>
                <textarea rows={3} value={prompt} onChange={(e) => { setPrompt(e.target.value); if (error) setError(null); }}
                  placeholder="Np. Dynamiczna rolka produktowa: ciemne tło z niebieską poświatą, szklana karta 3D…" className={inputCls} />
              </div>
              <div>
                <label className={lblCls}>Format</label>
                <div className="grid grid-cols-3 gap-2">
                  {ASPECTS.map((a) => (
                    <button key={a.id} type="button" onClick={() => setAspectRatio(a.id)}
                      className={`flex flex-col items-center rounded-xl border px-2 py-2.5 text-center transition cursor-pointer ${aspectRatio === a.id ? 'border-blue-500 bg-blue-500/15 text-blue-200' : 'border-white/[0.08] bg-[#111A2E] text-slate-300 hover:border-white/[0.2]'}`}>
                      <Film className="mb-1 h-4 w-4" /><span className="text-xs font-semibold">{a.label}</span><span className="text-[10.5px] text-slate-400">{a.desc}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className={lblCls}>Długość</label>
                  <div className="grid grid-cols-5 gap-1">
                    {DURATIONS.map((d) => <button key={d} type="button" onClick={() => setDurationSec(d)} className={`rounded-lg border py-1.5 text-xs font-semibold cursor-pointer ${durationSec === d ? 'border-blue-500 bg-blue-500/15 text-blue-200' : 'border-white/[0.08] bg-[#111A2E] text-slate-300'}`}>{d}s</button>)}
                  </div>
                </div>
                <div>
                  <label className={lblCls}>FPS</label>
                  <div className="grid grid-cols-2 gap-1">
                    {FPS_OPTIONS.map((f) => <button key={f} type="button" onClick={() => setFps(f)} className={`rounded-lg border py-1.5 text-xs font-semibold cursor-pointer ${fps === f ? 'border-blue-500 bg-blue-500/15 text-blue-200' : 'border-white/[0.08] bg-[#111A2E] text-slate-300'}`}>{f} fps</button>)}
                  </div>
                </div>
                <div>
                  <label className={lblCls}>Dźwięki SFX</label>
                  <button type="button" onClick={() => setEnableSfx((v) => !v)} className={`flex w-full items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs font-semibold cursor-pointer ${enableSfx ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200' : 'border-white/[0.08] bg-[#111A2E] text-slate-400'}`}>
                    {enableSfx ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}{enableSfx ? 'Tak' : 'Nie'}
                  </button>
                </div>
              </div>
              <div>
                <label className={lblCls}>Profil jakości</label>
                <div className="grid grid-cols-2 gap-2">
                  {PROFILES.map((p) => <button key={p.id} type="button" onClick={() => setProfile(p.id)} className={`flex items-center justify-center gap-2 rounded-xl border py-2 text-xs font-semibold cursor-pointer ${profile === p.id ? 'border-blue-500 bg-blue-500/15 text-blue-200' : 'border-white/[0.08] bg-[#111A2E] text-slate-300'}`}><span>{p.label}</span><span className="text-[10.5px] font-normal text-slate-400">{p.hint}</span></button>)}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={lblCls}>Model</label>
                  <select value={modelKey} onChange={(e) => setModelKey(e.target.value)} className={inputCls}>
                    {MODEL_OPTIONS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className={lblCls}>Effort</label>
                  <div className="grid grid-cols-3 gap-1">
                    {EFFORT_OPTIONS.map((e) => <button key={e.id} type="button" onClick={() => setEffort(e.id)} title={e.hint} className={`rounded-lg border py-2 text-xs font-semibold cursor-pointer ${effort === e.id ? 'border-blue-500 bg-blue-500/15 text-blue-200' : 'border-white/[0.08] bg-[#111A2E] text-slate-300'}`}>{e.label}</button>)}
                  </div>
                </div>
              </div>
              {error && <p className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</p>}
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] bg-[#070B14]/60 px-5 py-3">
          <span className="text-[11px] text-slate-400">{engineMode === 'local_remotion' ? 'AI Director → Remotion → FFmpeg SFX' : 'Chrome CDP → Lyria 3.5 → FFmpeg → Media Vault'}</span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="rounded-xl border border-white/[0.1] bg-[#111A2E] px-4 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/[0.08] cursor-pointer">
              {engineMode === 'gemini_web_pro' ? 'Zamknij' : 'Anuluj'}
            </button>
            {engineMode === 'local_remotion' && (
              <button type="button" disabled={!valid} onClick={handleGenerate} className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-emerald-500 px-4 py-1.5 text-xs font-semibold text-white shadow-lg transition hover:brightness-110 disabled:opacity-40 cursor-pointer">
                <Sparkles className="h-3.5 w-3.5" /> Generuj film
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
