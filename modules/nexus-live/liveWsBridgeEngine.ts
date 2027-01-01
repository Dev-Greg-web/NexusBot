import { EdgeNeuralTts, type TtsSpeakerLike } from './edgeNeuralTts.ts';
import type { LiveSessionSnapshot } from './liveTypes.ts';
import { LocalPiperTts } from './localPiperTts.ts';
import { getVoiceSettings } from './tinyAsrStt.ts';

export interface LiveTtsBundle {
  speaker: TtsSpeakerLike;
  edge: EdgeNeuralTts;
  piper: LocalPiperTts;
  activeEngine: 'edge' | 'piper';
  activeVoice: string;
}

export function createLiveTtsBundle(opts: {
  voice?: string;
  sendAudio: (payload: { playbackId: string; mimeType: string; dataBase64: string }) => boolean;
  sendStop: () => void;
}): LiveTtsBundle {
  const voiceCfg = getVoiceSettings();
  const preferredEngine = voiceCfg.ttsEngine === 'piper' ? 'piper' : 'edge';
  const preferredVoice =
    opts.voice && /^(pl-PL|en-US|en-GB)-\w+Neural$/i.test(opts.voice.trim())
      ? opts.voice.trim()
      : voiceCfg.ttsVoice || 'pl-PL-ZofiaNeural';

  const piper = new LocalPiperTts({
    voice: preferredVoice,
    sendAudio: opts.sendAudio,
    sendStop: opts.sendStop,
  });
  const edge = new EdgeNeuralTts({
    voice: preferredVoice,
    sendAudio: opts.sendAudio,
    sendStop: opts.sendStop,
    fallbackTts: piper,
  });

  return {
    speaker: preferredEngine === 'piper' ? piper : edge,
    edge,
    piper,
    activeEngine: preferredEngine,
    activeVoice: preferredVoice,
  };
}

export function enrichSnapshotWithVoiceState(
  snapshot: LiveSessionSnapshot,
  ttsBundle: LiveTtsBundle | null,
): LiveSessionSnapshot {
  const voiceCfg = getVoiceSettings();
  const ttsEngine = ttsBundle
    ? (ttsBundle.activeEngine === 'edge' ? ttsBundle.edge.getLastUsedEngine() : 'piper')
    : (voiceCfg.ttsEngine ?? 'edge');
  const ttsVoice = ttsBundle?.activeVoice ?? voiceCfg.ttsVoice ?? 'pl-PL-ZofiaNeural';
  return {
    ...snapshot,
    activeSttEngine: voiceCfg.effectiveEngine,
    activeSttLanguage: voiceCfg.sttLanguage,
    activeTtsEngine: ttsEngine,
    activeTtsVoice: ttsVoice,
  };
}

export function buildNaturalTaskAlert(type: 'completed' | 'failed' | 'approval', detail?: string): string {
  if (type === 'approval') return 'Zadanie w tle wymaga Twojego potwierdzenia.';
  if (type === 'failed') return 'Nie udało się dokończyć zadania w tle.';
  const d = String(detail ?? '').trim();
  const nb = d.match(/notatnik[a-ząćęłńóśźż]*\s+[„"']?([^.,!?;"'”]{2,40})[”"']?/i);
  if (nb) return `Gotowe, wszedłem do notatnika ${nb[1].trim()}.`;
  if (/notebook\s*lm/i.test(d)) return 'Gotowe, NotebookLM jest otwarty.';
  return 'Gotowe, zadanie w tle zakończone.';
}

export function isDuplicateSummary(a: string, b: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const na = norm(a);
  const nb = norm(b);
  return Boolean(na && nb && (na === nb || na.includes(nb) || nb.includes(na)));
}
