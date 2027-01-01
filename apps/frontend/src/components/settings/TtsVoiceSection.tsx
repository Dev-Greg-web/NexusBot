import { Volume2 } from 'lucide-react';
import type { TtsEngineId, VoiceSettingsState } from '../../utils/voiceSettingsApi';

interface TtsVoiceSectionProps {
  settings: VoiceSettingsState;
  onChange: (patch: Partial<Pick<VoiceSettingsState, 'ttsEngine' | 'ttsVoice'>>) => void;
}

const EDGE_VOICES = [
  { id: 'pl-PL-ZofiaNeural', label: 'Zofia (PL — domyślny, naturalny)' },
  { id: 'pl-PL-MarekNeural', label: 'Marek (PL — męski, naturalny)' },
  { id: 'en-US-AriaNeural', label: 'Aria (EN — naturalny)' },
];

export function TtsVoiceSection({ settings, onChange }: TtsVoiceSectionProps) {
  const ttsEngine: TtsEngineId = settings.ttsEngine === 'piper' ? 'piper' : 'edge';
  const ttsVoice = settings.ttsVoice || 'pl-PL-ZofiaNeural';

  return (
    <div className="space-y-2.5 border-t border-white/[0.08] pt-4">
      <div className="flex items-center gap-2">
        <Volume2 className="h-4 w-4 text-sky-400" />
        <h3 className="text-[14px] font-semibold text-zinc-100">Synteza mowy (TTS) — Głos asystenta</h3>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#141417] p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="tts-engine-select" className="text-[12.5px] font-medium text-zinc-200">
            Silnik TTS
          </label>
          <select
            id="tts-engine-select"
            value={ttsEngine}
            onChange={(e) => onChange({ ttsEngine: e.target.value as TtsEngineId })}
            className="rounded-lg border border-white/15 bg-[#0B1120] px-2.5 py-1 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]"
          >
            <option value="edge">Edge Neural (domyślny, 0 zł, naturalny)</option>
            <option value="piper">Piper.exe (fallback offline)</option>
          </select>
        </div>

        {ttsEngine === 'edge' && (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="tts-voice-select" className="text-[12.5px] font-medium text-zinc-200">
              Głos
            </label>
            <select
              id="tts-voice-select"
              value={ttsVoice}
              onChange={(e) => onChange({ ttsVoice: e.target.value })}
              className="rounded-lg border border-white/15 bg-[#0B1120] px-2.5 py-1 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]"
            >
              {EDGE_VOICES.map((v) => (
                <option key={v.id} value={v.id}>{v.label}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      <p className="text-[11px] text-zinc-500">
        Gdy brak internetu lub Edge Neural zwróci błąd, NEXUS automatycznie przełącza się na lokalny fallback offline (Piper / Windows TTS).
      </p>
    </div>
  );
}
