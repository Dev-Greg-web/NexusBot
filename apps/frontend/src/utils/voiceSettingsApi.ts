import { apiFetch } from './apiClient';

export type SttEngineId = 'tinyasr' | 'whisper';
export type SttLanguageMode = 'auto' | 'pl' | 'en';
export type TtsEngineId = 'edge' | 'piper';

export interface VoiceSettingsState {
  sttEngine: SttEngineId;
  sttLanguage: SttLanguageMode;
  vadEnabled: boolean;
  ttsEngine: TtsEngineId;
  ttsVoice: string;
  effectiveEngine: SttEngineId;
  whisperAvailableInMode: boolean;
  isCloud: boolean;
}

export interface TinyAsrPackInfo {
  id: string;
  label: string;
  languages: string[];
  sizeMb: number;
  minBytes: number;
  url: string;
  fallbackUrl: string;
  license: string;
  ramMb: number;
  vramMb: number;
  cachedLocally?: boolean;
  cachedBytes?: number;
}

export interface VoiceSettingsPayload {
  settings: VoiceSettingsState;
  packs: TinyAsrPackInfo[];
  wasmUrl?: string;
  vadUrl?: string;
}

export async function fetchVoiceSettings(): Promise<VoiceSettingsPayload> {
  const res = await apiFetch('/api/live/voice-settings', { method: 'GET' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as VoiceSettingsPayload;
}

export async function saveVoiceSettings(patch: Partial<Pick<VoiceSettingsState, 'sttEngine' | 'sttLanguage' | 'vadEnabled' | 'ttsEngine' | 'ttsVoice'>>): Promise<VoiceSettingsPayload> {
  const res = await apiFetch('/api/live/voice-settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as VoiceSettingsPayload;
}
