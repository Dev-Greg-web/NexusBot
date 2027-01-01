import React, { useState } from 'react';
import { Clock, Music, Sliders, Upload } from 'lucide-react';
import {
  uploadStagedGeminiFileApi,
  type GeminiBackgroundMode,
  type GeminiCaptionStyle,
  type GeminiLang,
  type GeminiMusicMode,
  type GeminiPacing,
  type GeminiQualityPreset,
  type GeminiSfxIntensity,
  type GeminiThreeDLevel,
} from '../../utils/geminiStudioApi';
import type { MotionAspectRatio } from '../../utils/motionStudioApi';

interface Props {
  durationSec: number; onDurationChange: (sec: number) => void;
  aspect: MotionAspectRatio; onAspectChange: (v: MotionAspectRatio) => void;
  quality: GeminiQualityPreset; onQualityChange: (v: GeminiQualityPreset) => void;
  backgroundMode: GeminiBackgroundMode; onBackgroundModeChange: (v: GeminiBackgroundMode) => void;
  pacing: GeminiPacing; onPacingChange: (v: GeminiPacing) => void;
  threeDLevel: GeminiThreeDLevel; onThreeDLevelChange: (v: GeminiThreeDLevel) => void;
  musicMode: GeminiMusicMode; onMusicModeChange: (v: GeminiMusicMode) => void;
  customMusicName?: string; onCustomMusicUploaded: (path: string, name: string) => void;
  sfx: boolean; onSfxChange: (v: boolean) => void;
  sfxIntensity: GeminiSfxIntensity; onSfxIntensityChange: (v: GeminiSfxIntensity) => void;
  captions: boolean; onCaptionsChange: (v: boolean) => void;
  captionStyle: GeminiCaptionStyle; onCaptionStyleChange: (v: GeminiCaptionStyle) => void;
  voiceover: boolean; onVoiceoverChange: (v: boolean) => void;
  voiceoverLang: GeminiLang; onVoiceoverLangChange: (v: GeminiLang) => void;
  language: GeminiLang; onLanguageChange: (v: GeminiLang) => void;
  isCloud: boolean;
}

const DURATION_CHIPS = [10, 15, 20, 30, 45, 60];
const FORMATS: Array<{ id: MotionAspectRatio; label: string }> = [
  { id: '9:16', label: '9:16 Shorts' },
  { id: '16:9', label: '16:9 YouTube' },
  { id: '1:1', label: '1:1 Kwadrat' },
];
const QUALITIES: Array<{ id: GeminiQualityPreset; label: string }> = [
  { id: 'preview_540p_30', label: '540p · 30' },
  { id: 'fullhd_1080p_30', label: '1080p · 30' },
  { id: 'fullhd_1080p_60', label: '1080p · 60' },
  { id: 'uhd_1440p_4k', label: '1440p / 4K' },
];
const BG_MODES: Array<{ id: GeminiBackgroundMode; label: string }> = [
  { id: 'dynamic_contrast', label: 'Kontrast' },
  { id: 'solid_dark', label: 'Ciemne' },
  { id: 'solid_light', label: 'Jasne' },
  { id: 'gradient_shader', label: 'Shader' },
];
const PACINGS: Array<{ id: GeminiPacing; label: string }> = [
  { id: 'calm', label: 'Spokojne' },
  { id: 'balanced', label: 'Balans' },
  { id: 'viral', label: 'Viral' },
  { id: 'hyper_cut', label: 'Hyper-cut' },
];
const THREE_D: Array<{ id: GeminiThreeDLevel; label: string }> = [
  { id: 'off', label: 'Czyste 2D' },
  { id: 'subtle', label: 'Subtelne 3D' },
  { id: 'full', label: 'Pełne 3D' },
];

export const VideoProductionControls: React.FC<Props> = (p) => {
  const [durDraft, setDurDraft] = useState(String(p.durationSec));
  const [musicMsg, setMusicMsg] = useState<string | null>(null);

  const chip = (active: boolean) =>
    `rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition cursor-pointer ${
      active
        ? 'border-blue-500 bg-blue-500/20 text-blue-200'
        : 'border-white/[0.08] bg-[#111A2E] text-slate-300 hover:border-white/[0.2]'
    }`;
  const lbl = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-400';

  const commitDuration = () => {
    const n = Number(durDraft);
    const clamped = Number.isFinite(n) ? Math.max(5, Math.min(120, Math.round(n))) : 20;
    setDurDraft(String(clamped));
    p.onDurationChange(clamped);
  };

  const handleMusicUpload = async (file?: File) => {
    if (!file || p.isCloud) return;
    setMusicMsg('Przesyłam audio…');
    const up = await uploadStagedGeminiFileApi('music', file);
    if (up.ok && up.filePath) {
      p.onCustomMusicUploaded(up.filePath, up.fileName ?? file.name);
      setMusicMsg(`Załadowano: ${up.fileName ?? file.name}`);
    } else setMusicMsg(up.error ?? 'Błąd uploadu audio.');
  };

  return (
    <div className="space-y-3">
      <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0D1321] p-4">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
          <Clock className="h-4 w-4 text-blue-400" />
          <span>Czas, Format & Jakość</span>
        </div>

        <div>
          <label className={lbl}>Długość (chipy lub 5–120s)</label>
          <div className="flex flex-wrap items-center gap-1.5">
            {DURATION_CHIPS.map((d) => (
              <button key={d} type="button" onClick={() => { p.onDurationChange(d); setDurDraft(String(d)); }} className={chip(p.durationSec === d)}>{d}s</button>
            ))}
            <input type="number" min={5} max={120} value={durDraft} onChange={(e) => setDurDraft(e.target.value)} onBlur={commitDuration}
              aria-label="Własna długość w sekundach"
              className="w-20 rounded-lg border border-white/[0.1] bg-[#070B14] px-2.5 py-1.5 text-center font-mono text-xs text-slate-100 outline-none focus:border-blue-500/60" />
            <span className="text-xs text-slate-400">sek.</span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className={lbl}>Format</label>
            <div className="grid grid-cols-3 gap-1.5">
              {FORMATS.map((f) => <button key={f.id} type="button" onClick={() => p.onAspectChange(f.id)} className={chip(p.aspect === f.id)}>{f.label}</button>)}
            </div>
          </div>
          <div>
            <label className={lbl}>Jakość i FPS</label>
            <div className="grid grid-cols-2 gap-1.5">
              {QUALITIES.map((q) => <button key={q.id} type="button" onClick={() => p.onQualityChange(q.id)} className={chip(p.quality === q.id)}>{q.label}</button>)}
            </div>
          </div>
        </div>
        <p className="text-[11px] text-slate-400">
          `1440p/4K` działa w lokalnym trybie segmentowym; dla Gemini Task optymalne jest `1080p · 30 fps`.
        </p>
      </div>

      <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0D1321] p-4">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
          <Sliders className="h-4 w-4 text-emerald-400" />
          <span>Tło, Dynamika & 3D</span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className={lbl}>Tło</label>
            <div className="grid grid-cols-2 gap-1.5">
              {BG_MODES.map((b) => <button key={b.id} type="button" onClick={() => p.onBackgroundModeChange(b.id)} className={chip(p.backgroundMode === b.id)}>{b.label}</button>)}
            </div>
          </div>
          <div>
            <label className={lbl}>Dynamika</label>
            <div className="grid grid-cols-2 gap-1.5">
              {PACINGS.map((x) => <button key={x.id} type="button" onClick={() => p.onPacingChange(x.id)} className={chip(p.pacing === x.id)}>{x.label}</button>)}
            </div>
          </div>
          <div>
            <label className={lbl}>Elementy 3D</label>
            <div className="grid grid-cols-1 gap-1.5">
              {THREE_D.map((t) => <button key={t.id} type="button" onClick={() => p.onThreeDLevelChange(t.id)} className={chip(p.threeDLevel === t.id)}>{t.label}</button>)}
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0D1321] p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <Music className="h-4 w-4 text-blue-400" />
            <span>Dźwięk, Napisy & Język</span>
          </div>
          <div className="flex gap-1">
            {(['EN', 'PL'] as GeminiLang[]).map((l) => (
              <button key={l} type="button" onClick={() => p.onLanguageChange(l)} className={chip(p.language === l)}>{l}</button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <label className={lbl}>Muzyka</label>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            <button type="button" onClick={() => p.onMusicModeChange('lyria_web')} className={chip(p.musicMode === 'lyria_web')}>Lyria 3.5 Web</button>
            <button type="button" onClick={() => p.onMusicModeChange('music_library')} className={chip(p.musicMode === 'music_library')}>Biblioteka</button>
            <button type="button" onClick={() => p.onMusicModeChange('custom_upload')} className={chip(p.musicMode === 'custom_upload' || p.musicMode === 'custom_file')}>Własny plik</button>
            <button type="button" onClick={() => p.onMusicModeChange('none')} className={chip(p.musicMode === 'none')}>Bez muzyki</button>
          </div>
          {(p.musicMode === 'custom_upload' || p.musicMode === 'custom_file') && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <label className="flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#111A2E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/[0.08] cursor-pointer">
                <Upload className="h-3.5 w-3.5 text-emerald-400" /> Wgraj .mp3 / .wav
                <input type="file" accept=".mp3,.wav,.m4a" disabled={p.isCloud} className="hidden" onChange={(e) => void handleMusicUpload(e.target.files?.[0])} />
              </label>
              {p.customMusicName ? <span className="text-xs text-emerald-300">{p.customMusicName}</span> : musicMsg ? <span className="text-xs text-blue-300">{musicMsg}</span> : null}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="space-y-1.5 rounded-xl border border-white/[0.08] bg-[#111A2E] p-2.5">
            <label className="flex items-center justify-between text-xs font-medium text-slate-200 cursor-pointer">
              <span>Efekty SFX</span>
              <input type="checkbox" checked={p.sfx} onChange={(e) => p.onSfxChange(e.target.checked)} className="accent-blue-500" />
            </label>
            <div className="grid grid-cols-2 gap-1">
              <button type="button" disabled={!p.sfx} onClick={() => p.onSfxIntensityChange('subtle')} className={`${chip(p.sfx && p.sfxIntensity === 'subtle')} py-1 text-[11px] disabled:opacity-40`}>Subtelne</button>
              <button type="button" disabled={!p.sfx} onClick={() => p.onSfxIntensityChange('punchy')} className={`${chip(p.sfx && p.sfxIntensity === 'punchy')} py-1 text-[11px] disabled:opacity-40`}>Wyraźne</button>
            </div>
          </div>

          <div className="space-y-1.5 rounded-xl border border-white/[0.08] bg-[#111A2E] p-2.5">
            <label className="flex items-center justify-between text-xs font-medium text-slate-200 cursor-pointer">
              <span>Napisy</span>
              <input type="checkbox" checked={p.captions} onChange={(e) => p.onCaptionsChange(e.target.checked)} className="accent-blue-500" />
            </label>
            <div className="grid grid-cols-2 gap-1">
              <button type="button" disabled={!p.captions} onClick={() => p.onCaptionStyleChange('kinetic_center')} className={`${chip(p.captions && p.captionStyle === 'kinetic_center')} py-1 text-[11px] disabled:opacity-40`}>Środek</button>
              <button type="button" disabled={!p.captions} onClick={() => p.onCaptionStyleChange('bottom_ass')} className={`${chip(p.captions && p.captionStyle === 'bottom_ass')} py-1 text-[11px] disabled:opacity-40`}>Dolne .ass</button>
            </div>
          </div>

          <div className="space-y-1.5 rounded-xl border border-white/[0.08] bg-[#111A2E] p-2.5">
            <label className="flex items-center justify-between text-xs font-medium text-slate-200 cursor-pointer">
              <span>Lektor TTS</span>
              <input type="checkbox" checked={p.voiceover} onChange={(e) => p.onVoiceoverChange(e.target.checked)} className="accent-blue-500" />
            </label>
            <div className="grid grid-cols-2 gap-1">
              <button type="button" disabled={!p.voiceover} onClick={() => p.onVoiceoverLangChange('PL')} className={`${chip(p.voiceover && p.voiceoverLang === 'PL')} py-1 text-[11px] disabled:opacity-40`}>PL</button>
              <button type="button" disabled={!p.voiceover} onClick={() => p.onVoiceoverLangChange('EN')} className={`${chip(p.voiceover && p.voiceoverLang === 'EN')} py-1 text-[11px] disabled:opacity-40`}>EN</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
