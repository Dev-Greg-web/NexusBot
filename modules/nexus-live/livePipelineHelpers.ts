import { LocalWhisperStt } from './localWhisperStt.ts';
import { LocalWindowsTts } from './localWindowsTts.ts';
import type { MaskedAudioResult, VoiceLockVerifyResult } from './voiceLockService.ts';
import type { LiveVoicePipelineMetrics, SttResult, VadConfig, VadSegment, VoiceStatus } from './voiceTypes.ts';

export const BARGE_IN_RMS_THRESHOLD = 0.022;
export const BARGE_IN_MIN_FRAMES = 3;
export const TRANSCRIBING_WATCHDOG_MS = 8_000;
export const THINKING_WATCHDOG_MS = 10_000;
export const SPEAKING_WATCHDOG_MS = 18_000;

export interface VoiceLockAdapter {
  isEnabled: () => boolean;
  isEnrolling?: () => boolean;
  getStatus?: () => { enrolled: boolean; threshold?: number };
  verify: (pcm16: Buffer, threshold?: number) => VoiceLockVerifyResult;
  maskNonOwnerAudio?: (pcm16: Buffer, threshold?: number) => MaskedAudioResult;
  onEnrolledSegment?: (segment: VadSegment) => void;
}

export interface LiveVoicePipelineOptions {
  vad?: import('./vadSegmenter.ts').VadSegmenter;
  vadConfig?: VadConfig;
  stt?: Pick<LocalWhisperStt, 'transcribe' | 'probe'>;
  tts?: Pick<LocalWindowsTts, 'speak' | 'interrupt' | 'isSpeaking'>;
  voiceLock?: VoiceLockAdapter;
  localStt?: boolean;
  localTts?: boolean;
  ttsVoice?: string;
  allowVoiceBargeIn?: boolean;
  postTtsCooldownMs?: number;
  transcribingTimeoutMs?: number;
  thinkingTimeoutMs?: number;
  speakingTimeoutMs?: number;
  onUtterance?: (text: string, stt: SttResult, segment: VadSegment, signal: AbortSignal) => Promise<string | void> | string | void;
  onLowConfidence?: (info: { reason: string; rmsPeak: number; durationMs: number; reply: string }) => void;
  onInterruptThinking?: (reason: string) => void;
  onStatus?: (status: VoiceStatus, detail?: string) => void;
  onMetrics?: (metrics: LiveVoicePipelineMetrics) => void;
  onVoiceLockRejected?: (info: { score: number; threshold: number; rmsPeak: number }) => void;
}

export function computeChunkRms(buf: Buffer): number {
  const samples = Math.floor(buf.length / 2);
  if (samples === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples; i++) {
    const s = buf.readInt16LE(i * 2) / 32768;
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / samples);
}

export function evaluateVoiceLockForSegment(
  voiceLock: VoiceLockAdapter,
  segment: VadSegment,
  onRejected?: (info: { score: number; threshold: number; rmsPeak: number }) => void,
): { allowed: true; pcm: Buffer } | { allowed: false } {
  if (!voiceLock.isEnabled()) return { allowed: true, pcm: segment.pcm };
  const vlStatus = voiceLock.getStatus?.();
  if (voiceLock.maskNonOwnerAudio && vlStatus?.enrolled) {
    const masked = voiceLock.maskNonOwnerAudio(segment.pcm, vlStatus.threshold);
    if (!masked.ok) {
      if (segment.rmsPeak >= 0.09) onRejected?.({ score: masked.maxScore, threshold: vlStatus.threshold ?? 0.5, rmsPeak: segment.rmsPeak });
      return { allowed: false };
    }
    return { allowed: true, pcm: masked.pcm };
  }
  const check = voiceLock.verify(segment.pcm);
  if (check.enrolled && !check.allowed) {
    if (segment.rmsPeak >= 0.09) onRejected?.({ score: check.score, threshold: check.threshold, rmsPeak: segment.rmsPeak });
    return { allowed: false };
  }
  return { allowed: true, pcm: segment.pcm };
}
