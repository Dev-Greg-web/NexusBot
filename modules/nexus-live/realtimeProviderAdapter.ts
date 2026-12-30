import type { ProviderId } from '../../shared/contracts/types.ts';
import type { LiveSessionConfig } from './liveTypes.ts';

export interface RealtimeProviderTelemetry {
  providerId: ProviderId;
  modelId: string | null;
  connected: boolean;
  startedAt: string | null;
  elapsedMs: number;
  maxDurationSec: number;
  audioChunksSent: number;
  framesSent: number;
  textMessagesSent: number;
  interrupts: number;
  lastError: string | null;
}

export type RealtimeProviderEvent =
  | { type: 'connected'; modelId: string }
  | { type: 'text.delta'; text: string }
  | { type: 'audio.delta'; dataBase64: string; mimeType: string }
  | { type: 'turn.complete' }
  | { type: 'interrupted'; reason: string }
  | { type: 'disconnected'; reason: string }
  | { type: 'error'; code: string; message: string };

export interface RealtimeConnectOptions {
  config: LiveSessionConfig;
  modelId?: string;
  currentSessionSpendUsd: number;
  systemInstruction?: string;
  onEvent: (event: RealtimeProviderEvent) => void;
  signal?: AbortSignal;
}

export interface RealtimeProviderAdapter {
  readonly id: ProviderId;
  readonly supportsAudioIn: boolean;
  readonly supportsAudioOut: boolean;
  readonly supportsVideoIn: boolean;
  readonly supportsTools: boolean;
  connect(opts: RealtimeConnectOptions): Promise<void>;
  sendAudio(pcmBase64: string, sampleRate?: number): Promise<void>;
  sendText(text: string): Promise<void>;
  sendFrame(jpegBase64: string, mimeType?: string): Promise<void>;
  interrupt(reason?: string): Promise<void>;
  disconnect(reason?: string): Promise<void>;
  getTelemetry(): RealtimeProviderTelemetry;
}
