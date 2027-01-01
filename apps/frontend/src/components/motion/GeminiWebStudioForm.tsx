import React, { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Sparkles, Type } from 'lucide-react';
import {
  getVideoStylePreset,
  type VideoStylePresetId,
} from '../../../../../modules/motion-studio/videoStylePresets';
import {
  fetchReelsPlanApi, toggleReelsPlanDayApi,
  type GeminiBackgroundMode, type GeminiCaptionStyle, type GeminiCtaType,
  type GeminiLang, type GeminiMusicMode, type GeminiPacing, type GeminiQualityPreset,
  type GeminiSfxIntensity, type GeminiStudioConfig, type GeminiThreeDLevel, type ReelsPlanDay,
} from '../../utils/geminiStudioApi';
import type { MotionAspectRatio } from '../../utils/motionStudioApi';
import { VideoProductionControls } from './VideoProductionControls';
import { VideoStylePicker } from './VideoStylePicker';
import { VideoStylePreview } from './VideoStylePreview';

interface Props {
  busy: boolean;
  isCloud: boolean;
  initialTopic?: string;
  onStart: (config: GeminiStudioConfig) => void;
}

const CTAS: GeminiCtaType[] = ['AUTO', 'DEMO', 'FEEDBACK', 'CONTRIBUTORS'];

export const GeminiWebStudioForm: React.FC<Props> = ({ busy, isCloud, initialTopic = '', onStart }) => {
  const [mobileTab, setMobileTab] = useState<'config' | 'preview'>('config');
  const [source, setSource] = useState<'plan_90' | 'custom'>('plan_90');
  const [days, setDays] = useState<ReelsPlanDay[]>([]);
  const [planSource, setPlanSource] = useState('');
  const [selectedDay, setSelectedDay] = useState(1);
  const [customTopic, setCustomTopic] = useState(initialTopic);
  const [customCta, setCustomCta] = useState<GeminiCtaType>('AUTO');
  const [stylePresetId, setStylePresetId] = useState<VideoStylePresetId>('auto');
  const [hoveredStyleId, setHoveredStyleId] = useState<VideoStylePresetId | null>(null);
  const [customStyle, setCustomStyle] = useState('');
  const [referenceFilePath, setReferenceFilePath] = useState<string | undefined>();
  const [referenceFileName, setReferenceFileName] = useState<string | undefined>();
  const [durationSec, setDurationSec] = useState(20);
  const [aspect, setAspect] = useState<MotionAspectRatio>('9:16');
  const [quality, setQuality] = useState<GeminiQualityPreset>('fullhd_1080p_30');
  const [backgroundMode, setBackgroundMode] = useState<GeminiBackgroundMode>('dynamic_contrast');
  const [pacing, setPacing] = useState<GeminiPacing>('viral');
  const [threeDLevel, setThreeDLevel] = useState<GeminiThreeDLevel>('full');
  const [musicMode, setMusicMode] = useState<GeminiMusicMode>('lyria_web');
  const [customMusicPath, setCustomMusicPath] = useState<string | undefined>();
  const [customMusicName, setCustomMusicName] = useState<string | undefined>();
  const [sfx, setSfx] = useState(true);
  const [sfxIntensity, setSfxIntensity] = useState<GeminiSfxIntensity>('punchy');
  const [captions, setCaptions] = useState(true);
  const [captionStyle, setCaptionStyle] = useState<GeminiCaptionStyle>('kinetic_center');
  const [voiceover, setVoiceover] = useState(false);
  const [voiceoverLang, setVoiceoverLang] = useState<GeminiLang>('PL');
  const [language, setLanguage] = useState<GeminiLang>('EN');
  const [autoDeleteChat, setAutoDeleteChat] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetchReelsPlanApi().then((res) => { if (res.ok) { setDays(res.days); setPlanSource(res.source ?? ''); } });
  }, []);

  const currentDay = days.find((d) => d.day === selectedDay) ?? null;
  const previewPreset = getVideoStylePreset(hoveredStyleId ?? stylePresetId);

  const handleToggleDone = async (d: ReelsPlanDay) => {
    if (isCloud) return;
    const res = await toggleReelsPlanDayApi(d.day, !d.done);
    if (res.ok && res.day) setDays((prev) => prev.map((item) => (item.day === d.day ? res.day! : item)));
  };

  const handleSubmit = () => {
    const topic = source === 'plan_90' ? (currentDay?.topic ?? '') : customTopic.trim();
    if (topic.length < 3) { setError('Podaj temat rolki (min. 3 znaki) lub wybierz dzień z planu.'); return; }
    setError(null);
    onStart({
      source, day: source === 'plan_90' ? selectedDay : undefined, dayType: source === 'plan_90' ? currentDay?.type : undefined,
      topic, cta: source === 'plan_90' ? (currentDay?.cta ?? 'DEMO') : customCta,
      captions, captionStyle, voiceover, voiceoverLang, musicMode, customMusicPath, sfx, sfxIntensity,
      aspect, durationSec, language, stylePresetId,
      customStyle: stylePresetId === 'custom' ? customStyle : undefined,
      referenceFilePath: stylePresetId === 'custom' ? referenceFilePath : undefined,
      quality, backgroundMode, pacing, threeDLevel, autoDeleteChat, autoDeleteBothChats: autoDeleteChat,
    });
  };

  const summaryChips = [
    `${durationSec}s`, aspect, quality.includes('1080p') ? '1080p' : quality.includes('540p') ? '540p' : '1440p/4K',
    threeDLevel === 'off' ? '2D' : threeDLevel === 'subtle' ? '3D UI' : 'Pełne 3D',
    musicMode === 'lyria_web' ? 'Lyria 3.5' : musicMode === 'none' ? 'Bez muzyki' : 'Własne audio',
    ...(sfx ? ['SFX'] : []), ...(captions ? ['Napisy'] : []), ...(voiceover ? [`TTS ${voiceoverLang}`] : []),
  ];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.08] bg-[#0D1321] p-1 lg:hidden">
        <button type="button" onClick={() => setMobileTab('config')} className={`rounded-lg py-2 text-xs font-semibold cursor-pointer ${mobileTab === 'config' ? 'bg-blue-600 text-white' : 'text-slate-400'}`}>Konfiguracja</button>
        <button type="button" onClick={() => setMobileTab('preview')} className={`rounded-lg py-2 text-xs font-semibold cursor-pointer ${mobileTab === 'preview' ? 'bg-blue-600 text-white' : 'text-slate-400'}`}>Podgląd & Start</button>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className={`${mobileTab === 'preview' ? 'hidden lg:block' : 'block'} space-y-3`}>
          <section className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0D1321] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1.5 rounded-xl bg-[#070B14] p-1">
                <button type="button" onClick={() => setSource('plan_90')} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${source === 'plan_90' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}>
                  <Calendar className="h-3.5 w-3.5" /> Plan 90 dni
                </button>
                <button type="button" onClick={() => setSource('custom')} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${source === 'custom' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'}`}>
                  <Type className="h-3.5 w-3.5" /> Własny temat
                </button>
              </div>
              {planSource === 'fallback' && <span className="rounded-md bg-[#111A2E] px-2 py-0.5 text-[11px] text-slate-400">Plan wbudowany (90 dni)</span>}
            </div>

            {source === 'plan_90' ? (
              <div className="space-y-2.5">
                <select value={selectedDay} onChange={(e) => setSelectedDay(Number(e.target.value))}
                  className="w-full rounded-xl border border-white/[0.1] bg-[#070B14] px-3 py-2 text-[13px] text-slate-100 outline-none focus:border-blue-500/60">
                  {days.map((d) => <option key={d.day} value={d.day}>{d.done ? '✓ ' : ''}Day {d.day} · {d.type} · [{d.cta}] — {d.topic.slice(0, 68)}</option>)}
                </select>
                {currentDay && (
                  <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#111A2E] p-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-blue-500/20 px-2 py-0.5 text-[11px] font-semibold text-blue-300">Day {currentDay.day}</span>
                        <span className="rounded-md bg-white/[0.08] px-2 py-0.5 text-[11px] text-slate-200">{currentDay.type}</span>
                        <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">CTA: {currentDay.cta}</span>
                      </div>
                      <p className="text-[13px] leading-relaxed text-slate-100">{currentDay.topic}</p>
                    </div>
                    <button type="button" onClick={() => void handleToggleDone(currentDay)} disabled={isCloud}
                      className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium cursor-pointer ${currentDay.done ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300' : 'border-white/[0.12] bg-[#070B14] text-slate-300 hover:text-white'}`}>
                      <CheckCircle2 className="h-3.5 w-3.5" /> {currentDay.done ? 'Opublikowano' : 'Odhacz'}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <textarea rows={2} value={customTopic} onChange={(e) => setCustomTopic(e.target.value)}
                  placeholder="Opisz temat rolki (np. Jak NEXUS montuje rolkę 3D bez płatnego API)…"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#070B14] px-3 py-2 text-[13px] text-slate-100 outline-none focus:border-blue-500/60" />
                <div className="grid grid-cols-4 gap-1.5">
                  {CTAS.map((c) => (
                    <button key={c} type="button" onClick={() => setCustomCta(c)}
                      className={`rounded-lg border py-1.5 text-xs font-semibold cursor-pointer ${customCta === c ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200' : 'border-white/[0.08] bg-[#111A2E] text-slate-400'}`}>
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          <VideoStylePicker
            selectedId={stylePresetId} onSelect={setStylePresetId} onHover={setHoveredStyleId}
            customStyle={customStyle} onCustomStyleChange={setCustomStyle}
            referenceName={referenceFileName}
            onReferenceUploaded={(p, n) => { setReferenceFilePath(p); setReferenceFileName(n); }}
            isCloud={isCloud}
          />

          <VideoProductionControls
            durationSec={durationSec} onDurationChange={setDurationSec}
            aspect={aspect} onAspectChange={setAspect} quality={quality} onQualityChange={setQuality}
            backgroundMode={backgroundMode} onBackgroundModeChange={setBackgroundMode}
            pacing={pacing} onPacingChange={setPacing} threeDLevel={threeDLevel} onThreeDLevelChange={setThreeDLevel}
            musicMode={musicMode} onMusicModeChange={setMusicMode} customMusicName={customMusicName}
            onCustomMusicUploaded={(p, n) => { setCustomMusicPath(p); setCustomMusicName(n); }}
            sfx={sfx} onSfxChange={setSfx} sfxIntensity={sfxIntensity} onSfxIntensityChange={setSfxIntensity}
            captions={captions} onCaptionsChange={setCaptions} captionStyle={captionStyle} onCaptionStyleChange={setCaptionStyle}
            voiceover={voiceover} onVoiceoverChange={setVoiceover} voiceoverLang={voiceoverLang} onVoiceoverLangChange={setVoiceoverLang}
            language={language} onLanguageChange={setLanguage} isCloud={isCloud}
          />
        </div>

        <aside className={`${mobileTab === 'config' ? 'hidden lg:block' : 'block'} space-y-3 lg:sticky lg:top-0`}>
          <VideoStylePreview
            preset={previewPreset} aspect={aspect} pacing={pacing} threeDLevel={threeDLevel}
            backgroundMode={backgroundMode} captions={captions} captionStyle={captionStyle} customStyle={customStyle}
          />

          <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0D1321] p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Podsumowanie produkcji</div>
            <div className="flex flex-wrap gap-1.5">
              {summaryChips.map((c) => (
                <span key={c} className="rounded-md border border-white/[0.08] bg-[#111A2E] px-2 py-0.5 text-[11px] font-medium text-slate-200">{c}</span>
              ))}
            </div>
            {error && <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200">{error}</p>}
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/[0.08] bg-[#111A2E] p-2.5 text-left transition hover:border-blue-400/40">
              <input type="checkbox" checked={autoDeleteChat} onChange={(e) => setAutoDeleteChat(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/25 bg-[#070B14] accent-blue-600" />
              <span className="space-y-0.5">
                <span className="block text-xs font-semibold text-slate-100">Usuń oba czaty po zakończeniu (Promptbook + Task)</span>
                <span className="block text-[11px] leading-snug text-slate-400">Chroni historię Gemini — usuwa dopiero po zweryfikowaniu Promptbook.md i MP4 w Media Vault</span>
              </span>
            </label>
            <button type="button" disabled={busy || isCloud} onClick={handleSubmit}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-emerald-500 py-3 text-[13px] font-semibold text-white shadow-lg shadow-blue-950/50 transition hover:brightness-110 disabled:opacity-40 cursor-pointer">
              <Sparkles className="h-4 w-4" />
              {busy ? 'Uruchamiam Chrome…' : 'Uruchom Gemini Pro Web (0 zł API)'}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
};
