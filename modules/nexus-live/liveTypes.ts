import type { ProviderId } from '../../shared/contracts/types.ts';
import type { LiveConversationMode } from './voiceTypes.ts';

export type LiveCostPolicyMode = 'FREE_ONLY' | 'HYBRID' | 'PAID_ALLOWED';
export type LiveSessionState = 'IDLE' | 'CONNECTING' | 'ACTIVE' | 'PAUSED' | 'ERROR' | 'ENDED';
export type LiveVisionMode = 'off' | 'on_demand' | 'event_driven' | 'continuous';
export type GeminiLiveModelId = 'gemini-live-1' | 'gemini-live-duplex-1' | 'gemini-4-live';

export interface LiveSessionConfig {
  costPolicyMode: LiveCostPolicyMode;
  paidApiEnabled: boolean;
  sessionSpendLimitUsd: number;
  localStt: boolean;
  localTts: boolean;
  geminiLiveOptIn: boolean;
  geminiLiveWarningAccepted: boolean;
  geminiMaxDurationSec: number;
  conversationMode?: LiveConversationMode;
  geminiLiveModel?: GeminiLiveModelId;
  visionMode: LiveVisionMode;
  visionPrivacyPaused: boolean;
  autoGrantDesktopConsent?: boolean;
  excludedWindowPatterns?: string[];
  sttBinaryPath?: string;
  sttModelPath?: string;
  sttEngine?: 'tinyasr' | 'whisper';
  ttsEngine?: 'edge' | 'piper';
  ttsVoice?: string;
  agentId?: string;
  continuousIntervalMs?: number;
  voiceLockEnabled?: boolean;
  voiceLockThreshold?: number;
}

export const DEFAULT_LIVE_CONFIG: LiveSessionConfig = {
  costPolicyMode: 'FREE_ONLY',
  paidApiEnabled: false,
  sessionSpendLimitUsd: 0,
  localStt: true,
  localTts: true,
  geminiLiveOptIn: false,
  geminiLiveWarningAccepted: false,
  geminiMaxDurationSec: 300,
  conversationMode: 'local',
  geminiLiveModel: 'gemini-live-1',
  visionMode: 'on_demand',
  visionPrivacyPaused: false,
  excludedWindowPatterns: ['keepass', 'bitwarden', '1password', 'lastpass', 'bank'],
  sttEngine: 'whisper',
  ttsEngine: 'edge',
  ttsVoice: 'pl-PL-ZofiaNeural',
  continuousIntervalMs: 2500,
};

export interface LiveAnnotation {
  id: string;
  kind: 'box' | 'arrow' | 'label' | 'pulse';
  x: number;
  y: number;
  width?: number;
  height?: number;
  toX?: number;
  toY?: number;
  label?: string;
  color?: string;
  ttlMs?: number;
}

export interface LiveTranscriptEntry {
  id: string;
  role: 'user' | 'assistant' | 'system';
  source: 'voice' | 'text' | 'handoff' | 'tool';
  text: string;
  final: boolean;
  timestamp: number;
  provider?: string;
  modelId?: string;
}

export interface LiveMetrics {
  lastModelProcessingMs: number | null;
  lastTotalWaitMs: number | null;
  lastTtsLatencyMs: number | null;
  droppedSilenceSegments: number;
  framesCaptured: number;
  framesSkippedUnchanged: number;
  turnsCompleted: number;
  bargeIns: number;
}

export interface LiveSessionSnapshot {
  sessionId: string | null;
  activeMode: 'LIVE';
  state: LiveSessionState;
  config: LiveSessionConfig;
  activeProvider: ProviderId | 'local' | null;
  activeModel: string | null;
  activeSttEngine?: string;
  activeSttLanguage?: string;
  activeTtsEngine?: string;
  activeTtsVoice?: string;
  estimatedSpendUsd: number;
  desktopConsentGranted: boolean;
  desktopConsentGrantedAt: string | null;
  voiceStatus: 'idle' | 'listening' | 'transcribing' | 'speaking' | 'missing_binary' | 'missing_model' | 'error';
  visionStatus: 'off' | 'ready' | 'capturing' | 'privacy_paused' | 'error';
  activeHandoffTaskId: string | null;
  lastError: string | null;
  lastWarning: string | null;
  startedAt: string | null;
  updatedAt: string;
  transcriptCount: number;
  metrics: LiveMetrics;
}

export type LiveWsClientMessage =
  | { type: 'session.start'; config?: Partial<LiveSessionConfig>; retry?: boolean }
  | { type: 'session.stop'; reason?: string }
  | { type: 'session.config'; patch: Partial<LiveSessionConfig> }
  | { type: 'consent.set'; granted: boolean }
  | { type: 'input.text'; text: string }
  | { type: 'input.audio_pcm'; dataBase64: string; sampleRate?: number }
  | { type: 'input.audio_flush' }
  | { type: 'tts.ended'; playbackId?: string }
  | { type: 'barge_in'; reason?: string }
  | { type: 'vision.capture'; reason?: string }
  | { type: 'vision.privacy'; paused: boolean }
  | { type: 'tool.request'; toolName: string; args: Record<string, unknown> }
  | { type: 'handoff.to_orchestrator'; prompt: string; agentId?: string }
  | { type: 'overlay.annotate'; annotation: LiveAnnotation }
  | { type: 'overlay.clear' }
  | { type: 'reclaim_control'; reason?: string }
  | { type: 'emergency_stop'; reason?: string }
  | { type: 'voice_lock.enroll_start' }
  | { type: 'voice_lock.enroll_cancel' }
  | { type: 'voice_lock.clear' };

export type LiveWsServerMessage =
  | { type: 'session.snapshot'; snapshot: LiveSessionSnapshot }
  | { type: 'transcript'; entry: LiveTranscriptEntry }
  | { type: 'assistant.delta'; text: string; replace?: boolean }
  | { type: 'assistant.done'; provider: string; modelId: string; estimatedSpendUsd: number }
  | { type: 'tts.audio'; playbackId: string; mimeType: string; dataBase64: string }
  | { type: 'tts.audio_pcm'; playbackId: string; sampleRate: number; dataBase64: string }
  | { type: 'tts.stop' }
  | { type: 'status.detail'; mode: string; detail: string }
  | { type: 'vision.frame'; capturedAt: string; activeWindow: string | null; screenHash: string; skipped: boolean }
  | { type: 'overlay.annotation'; annotation: LiveAnnotation }
  | { type: 'overlay.clear' }
  | { type: 'handoff.created'; taskId: string; prompt: string; releasedDesktop: boolean }
  | { type: 'voice_lock.status'; status: { enabled: boolean; enrolled: boolean; enrolling: boolean; progress: number; total: number; lastScore: number | null; lastAllowed: boolean | null; modelReady: boolean; threshold: number } }
  | { type: 'error'; code: string; message: string };

export function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

export function sanitizeLiveConfigPatch(raw: unknown): Partial<LiveSessionConfig> {
  if (!isRecord(raw)) return {};
  const out: Partial<LiveSessionConfig> = {};
  if (raw.costPolicyMode === 'FREE_ONLY' || raw.costPolicyMode === 'HYBRID' || raw.costPolicyMode === 'PAID_ALLOWED') {
    out.costPolicyMode = raw.costPolicyMode;
  }
  if (typeof raw.paidApiEnabled === 'boolean') out.paidApiEnabled = raw.paidApiEnabled;
  if (typeof raw.sessionSpendLimitUsd === 'number' && Number.isFinite(raw.sessionSpendLimitUsd) && raw.sessionSpendLimitUsd >= 0) {
    out.sessionSpendLimitUsd = Math.min(100, raw.sessionSpendLimitUsd);
  }
  if (typeof raw.localStt === 'boolean') out.localStt = raw.localStt;
  if (typeof raw.localTts === 'boolean') out.localTts = raw.localTts;
  if (typeof raw.geminiLiveOptIn === 'boolean') out.geminiLiveOptIn = raw.geminiLiveOptIn;
  if (typeof raw.geminiLiveWarningAccepted === 'boolean') out.geminiLiveWarningAccepted = raw.geminiLiveWarningAccepted;
  if (typeof raw.geminiMaxDurationSec === 'number' && Number.isFinite(raw.geminiMaxDurationSec) && raw.geminiMaxDurationSec > 0) {
    out.geminiMaxDurationSec = Math.min(3600, Math.max(30, Math.round(raw.geminiMaxDurationSec)));
  }
  if (raw.conversationMode === 'local' || raw.conversationMode === 'gemini_live_1' || raw.conversationMode === 'gemini_live_duplex_1') {
    out.conversationMode = raw.conversationMode;
  }
  if (raw.geminiLiveModel === 'gemini-live-1' || raw.geminiLiveModel === 'gemini-live-duplex-1' || raw.geminiLiveModel === 'gemini-4-live') {
    out.geminiLiveModel = raw.geminiLiveModel;
  }
  if (raw.visionMode === 'off' || raw.visionMode === 'on_demand' || raw.visionMode === 'event_driven' || raw.visionMode === 'continuous') {
    out.visionMode = raw.visionMode;
  }
  if (typeof raw.visionPrivacyPaused === 'boolean') out.visionPrivacyPaused = raw.visionPrivacyPaused;
  if (typeof raw.sttBinaryPath === 'string') out.sttBinaryPath = raw.sttBinaryPath.trim() || undefined;
  if (typeof raw.sttModelPath === 'string') out.sttModelPath = raw.sttModelPath.trim() || undefined;
  if (typeof raw.ttsVoice === 'string' && raw.ttsVoice.trim()) out.ttsVoice = raw.ttsVoice.trim().slice(0, 120);
  if (typeof raw.agentId === 'string' && raw.agentId.trim()) out.agentId = raw.agentId.trim().slice(0, 100);
  if (typeof raw.continuousIntervalMs === 'number' && Number.isFinite(raw.continuousIntervalMs)) {
    out.continuousIntervalMs = Math.max(1500, Math.min(30_000, Math.round(raw.continuousIntervalMs)));
  }
  if (Array.isArray(raw.excludedWindowPatterns)) {
    out.excludedWindowPatterns = raw.excludedWindowPatterns
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .map((x) => x.trim().toLowerCase())
      .slice(0, 30);
  }
  return out;
}
