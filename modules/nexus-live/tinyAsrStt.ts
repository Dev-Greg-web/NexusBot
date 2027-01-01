import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { writeFileAtomicSyncWithRetry } from '../../shared/utils/atomicWrite.ts';
import manifestJson from '../../shared/voice/tinyasrManifest.json' with { type: 'json' };

export type SttEngineId = 'tinyasr' | 'whisper';
export type SttLanguageMode = 'auto' | 'pl' | 'en';
export type TtsEngineId = 'edge' | 'piper';

export interface VoiceSettings {
  sttEngine: SttEngineId;
  sttLanguage: SttLanguageMode;
  vadEnabled: boolean;
  ttsEngine: TtsEngineId;
  ttsVoice: string;
}

export interface TinyAsrPackSpec {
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
}

export interface TinyAsrManifest {
  engine: 'tinyasr';
  license: string;
  source: string;
  repositoryUrl: string;
  wasmUrl: string;
  vadUrl: string;
  updatedAt: string;
  defaultLanguage: string;
  notes: string;
  packs: TinyAsrPackSpec[];
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  sttEngine: 'whisper',
  sttLanguage: 'auto',
  vadEnabled: true,
  ttsEngine: 'edge',
  ttsVoice: 'pl-PL-ZofiaNeural',
};

function getSettingsPath(): string {
  return process.env.NEXUS_VOICE_SETTINGS_PATH?.trim() || path.resolve(process.cwd(), 'data', 'voice-settings.json');
}

export function getTinyAsrModelsDir(): string {
  return process.env.NEXUS_TINYASR_DIR?.trim() || path.resolve(process.cwd(), 'data', 'models', 'tinyasr');
}

export function getTinyAsrManifest(): TinyAsrManifest {
  return manifestJson as TinyAsrManifest;
}

export function resolveEffectiveSttEngine(requested: SttEngineId, isCloud = getRuntimeConfig().isCloud): {
  effective: SttEngineId;
  forcedFallback: boolean;
  reason: string | null;
} {
  if (isCloud && requested === 'whisper') {
    return {
      effective: 'tinyasr',
      forcedFallback: true,
      reason: 'Whisper.cpp jest dostępny tylko lokalnie — w trybie Cloud używany jest TinyASR (WASM).',
    };
  }
  return { effective: requested, forcedFallback: false, reason: null };
}

export function getVoiceSettings(): VoiceSettings & {
  effectiveEngine: SttEngineId;
  whisperAvailableInMode: boolean;
  isCloud: boolean;
} {
  const isCloud = getRuntimeConfig().isCloud;
  let stored: Partial<VoiceSettings> = {};
  try {
    const filePath = getSettingsPath();
    if (existsSync(filePath)) {
      stored = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<VoiceSettings>;
    }
  } catch {
    stored = {};
  }
  const defaultStt: SttEngineId = isCloud ? 'tinyasr' : 'whisper';
  const sttEngine: SttEngineId =
    stored.sttEngine === 'whisper' || stored.sttEngine === 'tinyasr'
      ? stored.sttEngine
      : defaultStt;
  const sttLanguage: SttLanguageMode =
    stored.sttLanguage === 'pl' || stored.sttLanguage === 'en' ? stored.sttLanguage : 'auto';
  const vadEnabled = typeof stored.vadEnabled === 'boolean' ? stored.vadEnabled : true;
  const ttsEngine: TtsEngineId = stored.ttsEngine === 'piper' ? 'piper' : 'edge';
  const ttsVoice =
    typeof stored.ttsVoice === 'string' && /^(pl-PL|en-US|en-GB)-\w+Neural$/i.test(stored.ttsVoice.trim())
      ? stored.ttsVoice.trim()
      : 'pl-PL-ZofiaNeural';
  const resolved = resolveEffectiveSttEngine(sttEngine, isCloud);
  return {
    sttEngine,
    sttLanguage,
    vadEnabled,
    ttsEngine,
    ttsVoice,
    effectiveEngine: resolved.effective,
    whisperAvailableInMode: !isCloud,
    isCloud,
  };
}

export function updateVoiceSettings(patch: Partial<VoiceSettings>) {
  const current = getVoiceSettings();
  const isCloud = getRuntimeConfig().isCloud;
  const requestedEngine: SttEngineId =
    patch.sttEngine === 'whisper'
      ? isCloud ? 'tinyasr' : 'whisper'
      : patch.sttEngine === 'tinyasr'
        ? 'tinyasr'
        : current.sttEngine;
  const sttLanguage: SttLanguageMode =
    patch.sttLanguage === 'pl' || patch.sttLanguage === 'en' || patch.sttLanguage === 'auto'
      ? patch.sttLanguage
      : current.sttLanguage;
  const vadEnabled = typeof patch.vadEnabled === 'boolean' ? patch.vadEnabled : current.vadEnabled;
  const ttsEngine: TtsEngineId =
    patch.ttsEngine === 'piper' ? 'piper' : patch.ttsEngine === 'edge' ? 'edge' : current.ttsEngine;
  const ttsVoice =
    typeof patch.ttsVoice === 'string' && /^(pl-PL|en-US|en-GB)-\w+Neural$/i.test(patch.ttsVoice.trim())
      ? patch.ttsVoice.trim()
      : current.ttsVoice;

  const next: VoiceSettings = { sttEngine: requestedEngine, sttLanguage, vadEnabled, ttsEngine, ttsVoice };
  if (!isCloud) {
    try {
      const filePath = getSettingsPath();
      mkdirSync(path.dirname(filePath), { recursive: true });
      writeFileAtomicSyncWithRetry(filePath, JSON.stringify(next, null, 2));
    } catch {
      // Non-fatal on read-only paths
    }
  }
  return getVoiceSettings();
}

export function getLocalTinyAsrPackStatus() {
  const dir = getTinyAsrModelsDir();
  return getTinyAsrManifest().packs.map((pack) => {
    const filePath = path.join(dir, `${pack.id}.bin`);
    const exists = existsSync(filePath);
    const sizeBytes = exists ? statSync(filePath).size : 0;
    return {
      ...pack,
      cachedLocally: exists && sizeBytes >= pack.minBytes,
      cachedBytes: sizeBytes,
    };
  });
}
