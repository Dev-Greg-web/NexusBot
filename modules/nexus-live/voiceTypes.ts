export const PCM_FORMAT = {
  sampleRate: 16_000,
  channels: 1,
  bitDepth: 16,
  bytesPerSample: 2,
  encoding: 'int16_le',
} as const;

export type PcmFormat = typeof PCM_FORMAT;

export const LOW_CONFIDENCE_SPEECH_REPLY = 'Przepraszam, nie zrozumiałem — powtórz proszę.';

export type LiveConversationMode = 'local' | 'gemini_live_1' | 'gemini_live_duplex_1';

export interface VadSegment {
  pcm: Buffer;
  samples: number;
  durationMs: number;
  rmsPeak: number;
  startedAt: number;
  endedAt: number;
}

export interface VadConfig {
  sampleRate?: number;
  rmsThreshold?: number;
  hangoverMs?: number;
  minSpeechMs?: number;
  maxUtteranceMs?: number;
  preRollMs?: number;
}

export interface VadStats {
  droppedSilenceSegments: number;
  emittedSegments: number;
  isSpeaking: boolean;
  bufferedMs: number;
}

export type SttDiagnosticCode =
  | 'MISSING_BINARY'
  | 'MISSING_MODEL'
  | 'CANCELLED'
  | 'TIMEOUT'
  | 'PROCESS_ERROR'
  | 'EMPTY_AUDIO';

export interface DownloadArtifactSpec {
  id: string;
  name: string;
  version: string;
  sizeMb: number;
  url: string;
  license: string;
  ramMb: number;
  vramMb: number;
  notes: string;
}

export const WHISPER_DOWNLOAD_SPEC = {
  binaryWindowsCpu: {
    id: 'whisper-cpp-win-cpu',
    name: 'whisper.cpp Windows x64 CPU (whisper-cli.exe)',
    version: 'b1.7.x',
    sizeMb: 18,
    url: 'https://github.com/ggml-org/whisper.cpp/releases',
    license: 'MIT',
    ramMb: 256,
    vramMb: 0,
    notes: 'Extract whisper-cli.exe and DLLs, then set NEXUS_WHISPER_BIN or sttBinaryPath.',
  },
  binaryWindowsCuda: {
    id: 'whisper-cpp-win-cuda',
    name: 'whisper.cpp Windows x64 CUDA (whisper-cli.exe)',
    version: 'b1.7.x',
    sizeMb: 420,
    url: 'https://github.com/ggml-org/whisper.cpp/releases',
    license: 'MIT',
    ramMb: 512,
    vramMb: 1024,
    notes: 'Optional NVIDIA GPU build for faster Polish transcription.',
  },
  modelSmallQ5_1: {
    id: 'ggml-small-q5_1',
    name: 'Whisper small-q5_1 (GGML)',
    version: 'q5_1',
    sizeMb: 190,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin',
    license: 'MIT',
    ramMb: 850,
    vramMb: 750,
    notes: 'Recommended Polish accuracy/speed balance (~190 MB). Set NEXUS_WHISPER_MODEL or sttModelPath.',
  },
  optionalPiperPolish: {
    id: 'piper-pl-gosia-medium',
    name: 'Piper TTS pl_PL-gosia-medium (optional neural Polish TTS)',
    version: 'medium',
    sizeMb: 63,
    url: 'https://huggingface.co/rhasspy/piper-voices/tree/main/pl/pl_PL/gosia/medium',
    license: 'MIT',
    ramMb: 220,
    vramMb: 0,
    notes: 'Optional upgrade over built-in Windows SAPI Microsoft Paulina Desktop.',
  },
} as const satisfies Record<string, DownloadArtifactSpec>;

export interface SttResult {
  ok: boolean;
  text: string;
  language: string;
  modelProcessingMs: number;
  totalWaitMs: number;
  lowConfidence?: boolean;
  noSpeechProb?: number;
  avgLogprob?: number;
  errorCode?: SttDiagnosticCode;
  error?: string;
  binaryPath?: string;
  modelPath?: string;
  downloadSpec?: typeof WHISPER_DOWNLOAD_SPEC;
}

export interface WindowsVoiceInfo {
  name: string;
  culture: string;
  gender: string;
  age: string;
  description: string;
}

export interface TtsSpeakResult {
  ok: boolean;
  voice: string;
  latencyMs: number;
  durationMs: number;
  interrupted: boolean;
  error?: string;
}

export type VoiceStatus =
  | 'idle'
  | 'listening'
  | 'transcribing'
  | 'speaking'
  | 'missing_binary'
  | 'missing_model'
  | 'error';

export interface LiveVoicePipelineMetrics {
  lastModelProcessingMs: number | null;
  lastTotalWaitMs: number | null;
  lastTtsLatencyMs: number | null;
  droppedSilenceSegments: number;
  utterancesProcessed: number;
  bargeIns: number;
}
