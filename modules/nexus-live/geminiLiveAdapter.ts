import WebSocket from 'ws';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { getSecret } from '../../shared/security/secrets.ts';
import { evaluateLiveModelAccess } from './liveCostPolicy.ts';
import type {
  RealtimeConnectOptions,
  RealtimeProviderAdapter,
  RealtimeProviderEvent,
  RealtimeProviderTelemetry,
} from './realtimeProviderAdapter.ts';

export const GEMINI_LIVE_MODELS = [
  'gemini-live-1',
  'gemini-live-duplex-1',
  'gemini-4-live',
] as const;

export const DEFAULT_GEMINI_LIVE_MODEL = 'gemini-live-1';
export const DEFAULT_GEMINI_VOICE_NAME = 'Aoede';
export const GEMINI_WS_ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

export interface GeminiLiveWsLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'open', cb: () => void): unknown;
  on(event: 'message', cb: (data: WebSocket.RawData) => void): unknown;
  on(event: 'close', cb: (code: number, reason: Buffer) => void): unknown;
  on(event: 'error', cb: (err: Error) => void): unknown;
}

export interface GeminiLiveAdapterDeps {
  getApiKey?: () => string | null;
  createSocket?: (url: string) => GeminiLiveWsLike;
}

const WS_OPEN = 1;

export function buildGeminiLiveSetupPayload(opts: {
  modelId: string;
  languageCode?: string;
  voiceName?: string;
  systemInstruction?: string;
  functionDeclarations?: Array<Record<string, unknown>>;
}): Record<string, unknown> {
  const speechConfig: Record<string, unknown> = {
    voiceConfig: { prebuiltVoiceConfig: { voiceName: opts.voiceName || DEFAULT_GEMINI_VOICE_NAME } },
  };
  if (opts.languageCode) {
    speechConfig.languageCode = opts.languageCode;
  }
  const setup: Record<string, unknown> = {
    model: opts.modelId.startsWith('models/') ? opts.modelId : `models/${opts.modelId}`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig,
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  };
  if (opts.systemInstruction?.trim()) {
    setup.systemInstruction = { parts: [{ text: opts.systemInstruction.trim() }] };
  }
  if (opts.functionDeclarations && opts.functionDeclarations.length > 0) {
    setup.tools = [{ functionDeclarations: opts.functionDeclarations }];
  }
  return { setup };
}

export class GeminiLiveAdapter implements RealtimeProviderAdapter {
  readonly id = 'gemini' as const;
  readonly supportsAudioIn = true;
  readonly supportsAudioOut = true;
  readonly supportsVideoIn = true;
  readonly supportsTools = true;

  private readonly getApiKey: () => string | null;
  private readonly createSocket: (url: string) => GeminiLiveWsLike;

  private ws: GeminiLiveWsLike | null = null;
  private onEvent: ((event: RealtimeProviderEvent) => void) | null = null;
  private durationTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubKill: (() => void) | null = null;
  private abortListener: (() => void) | null = null;
  private abortSignal: AbortSignal | null = null;

  private modelId: string | null = null;
  private startedAtMs: number | null = null;
  private maxDurationSec = 0;
  private connected = false;
  private audioChunksSent = 0;
  private framesSent = 0;
  private textMessagesSent = 0;
  private interrupts = 0;
  private lastError: string | null = null;

  constructor(deps: GeminiLiveAdapterDeps = {}) {
    this.getApiKey = deps.getApiKey ?? (() => getSecret('gemini'));
    this.createSocket = deps.createSocket ?? ((url) => new WebSocket(url));
  }

  async connect(opts: RealtimeConnectOptions): Promise<void> {
    const modelId = opts.modelId?.trim() || opts.config.geminiLiveModel || DEFAULT_GEMINI_LIVE_MODEL;
    const access = evaluateLiveModelAccess({
      config: opts.config,
      provider: 'gemini',
      modelId,
      pricingInput: null,
      pricingOutput: null,
      isFree: false,
      currentSessionSpendUsd: opts.currentSessionSpendUsd,
      isRealtime: true,
      hasMeasurableCap: opts.config.geminiMaxDurationSec > 0,
    });
    if (!access.allowed) {
      const msg = access.reason ?? 'Gemini Live zablokowany przez politykę kosztów.';
      this.lastError = msg;
      opts.onEvent({ type: 'error', code: access.code ?? 'POLICY_BLOCKED', message: msg });
      throw new Error(msg);
    }
    if (killSwitch.isStopped()) {
      const msg = 'Emergency Stop aktywny — nie można połączyć Gemini Live.';
      this.lastError = msg;
      opts.onEvent({ type: 'error', code: 'EMERGENCY_STOP', message: msg });
      throw new Error(msg);
    }
    const apiKey = this.getApiKey();
    if (!apiKey) {
      const msg = 'Brak skonfigurowanego klucza Gemini API po stronie backendu.';
      this.lastError = msg;
      opts.onEvent({ type: 'error', code: 'MISSING_API_KEY', message: msg });
      throw new Error(msg);
    }

    if (this.ws) await this.disconnect('reconnect');

    this.onEvent = opts.onEvent; this.modelId = modelId; this.maxDurationSec = opts.config.geminiMaxDurationSec;
    this.startedAtMs = Date.now(); this.lastError = null;
    this.audioChunksSent = 0; this.framesSent = 0; this.textMessagesSent = 0;
    const ws = this.createSocket(`${GEMINI_WS_ENDPOINT}?key=${encodeURIComponent(apiKey)}`);
    this.ws = ws;
    this.unsubKill = killSwitch.registerKillHook((reason) => { void this.disconnect(`emergency_stop:${reason}`); });
    if (opts.signal) {
      this.abortSignal = opts.signal;
      this.abortListener = () => { void this.disconnect('aborted'); };
      opts.signal.addEventListener('abort', this.abortListener, { once: true });
    }
    this.durationTimer = setTimeout(() => {
      const msg = `Przekroczono maksymalny czas sesji Gemini Live (${this.maxDurationSec}s).`;
      this.lastError = msg; this.onEvent?.({ type: 'error', code: 'DURATION_LIMIT_EXCEEDED', message: msg });
      void this.disconnect('duration_limit_exceeded');
    }, this.maxDurationSec * 1000);
    this.durationTimer.unref?.();
    const languageCode = opts.languageCode ?? (modelId === 'gemini-live-duplex-1' ? undefined : 'pl-PL');
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      ws.on('open', () => {
        if (this.ws !== ws) return;
        this.connected = true;
        ws.send(JSON.stringify(buildGeminiLiveSetupPayload({ modelId, languageCode, voiceName: opts.voiceName, systemInstruction: opts.systemInstruction, functionDeclarations: opts.functionDeclarations })));
        this.onEvent?.({ type: 'connected', modelId });
        if (!settled) { settled = true; resolve(); }
      });
      ws.on('message', (raw) => this.handleIncoming(raw));
      ws.on('error', (err) => {
        this.lastError = err.message || 'Gemini Live WebSocket error';
        this.onEvent?.({ type: 'error', code: 'WS_ERROR', message: this.lastError });
        if (!settled) { settled = true; reject(err); }
      });
      ws.on('close', (_code, reasonBuf) => {
        const reason = reasonBuf?.toString('utf8') || 'closed';
        if (this.ws === ws) { this.cleanupResources(); this.onEvent?.({ type: 'disconnected', reason }); }
        if (!settled) { settled = true; reject(new Error(`Gemini Live zamknięty przed otwarciem: ${reason}`)); }
      });
    });
  }

  private handleIncoming(raw: WebSocket.RawData): void {
    try {
      const text = typeof raw === 'string' ? raw : raw.toString('utf8');
      const data = JSON.parse(text) as {
        serverContent?: {
          interrupted?: boolean;
          turnComplete?: boolean;
          inputTranscription?: { text?: string };
          outputTranscription?: { text?: string };
          modelTurn?: { parts?: Array<{ text?: string; inlineData?: { data?: string; mimeType?: string } }> };
        };
        toolCall?: { functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }> };
      };
      if (Array.isArray(data.toolCall?.functionCalls)) {
        for (const fc of data.toolCall.functionCalls) {
          if (fc.name) {
            this.onEvent?.({ type: 'tool.call', id: fc.id || fc.name, name: fc.name, args: fc.args || {} });
          }
        }
      }
      const content = data.serverContent;
      if (!content) return;
      if (content.inputTranscription?.text) {
        this.onEvent?.({ type: 'input.transcript', text: content.inputTranscription.text });
      }
      if (content.outputTranscription?.text) {
        this.onEvent?.({ type: 'text.delta', text: content.outputTranscription.text });
      }
      for (const part of content.modelTurn?.parts ?? []) {
        if (typeof part.text === 'string' && part.text.length > 0) {
          this.onEvent?.({ type: 'text.delta', text: part.text });
        }
        if (part.inlineData?.data && part.inlineData.mimeType) {
          this.onEvent?.({ type: 'audio.delta', dataBase64: part.inlineData.data, mimeType: part.inlineData.mimeType });
        }
      }
      if (content.interrupted) {
        this.interrupts += 1;
        this.onEvent?.({ type: 'interrupted', reason: 'server_interrupted' });
      }
      if (content.turnComplete) this.onEvent?.({ type: 'turn.complete' });
    } catch {
      this.onEvent?.({ type: 'error', code: 'INVALID_FRAME', message: 'Nieprawidłowa odpowiedź JSON z Gemini Live.' });
    }
  }

  private assertOpen(): GeminiLiveWsLike {
    if (!this.ws || !this.connected || this.ws.readyState !== WS_OPEN) {
      throw new Error('Gemini Live nie jest połączony.');
    }
    return this.ws;
  }

  async sendAudio(pcmBase64: string, sampleRate = 16000): Promise<void> {
    this.assertOpen().send(JSON.stringify({
      realtimeInput: { mediaChunks: [{ mimeType: `audio/pcm;rate=${sampleRate}`, data: pcmBase64 }] },
    }));
    this.audioChunksSent += 1;
  }

  async sendText(text: string): Promise<void> {
    this.assertOpen().send(JSON.stringify({
      clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true },
    }));
    this.textMessagesSent += 1;
  }

  async sendFrame(jpegBase64: string, mimeType = 'image/jpeg'): Promise<void> {
    this.assertOpen().send(JSON.stringify({
      realtimeInput: { mediaChunks: [{ mimeType, data: jpegBase64 }] },
    }));
    this.framesSent += 1;
  }

  async sendToolResponse(responses: Array<{ id: string; name: string; response: Record<string, unknown> }>): Promise<void> {
    this.assertOpen().send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
  }

  async interrupt(reason = 'barge_in'): Promise<void> {
    this.interrupts += 1;
    this.onEvent?.({ type: 'interrupted', reason });
    await this.disconnect(`interrupt:${reason}`);
  }

  async disconnect(reason = 'client_disconnect'): Promise<void> {
    const ws = this.ws;
    this.cleanupResources();
    if (ws) {
      try { ws.close(1000, reason.slice(0, 120)); } catch { /* ignore */ }
      this.onEvent?.({ type: 'disconnected', reason });
    }
  }

  private cleanupResources(): void {
    this.ws = null;
    this.connected = false;
    if (this.durationTimer) { clearTimeout(this.durationTimer); this.durationTimer = null; }
    if (this.unsubKill) { this.unsubKill(); this.unsubKill = null; }
    if (this.abortSignal && this.abortListener) this.abortSignal.removeEventListener('abort', this.abortListener);
    this.abortSignal = null;
    this.abortListener = null;
  }

  getTelemetry(): RealtimeProviderTelemetry {
    return {
      providerId: this.id, modelId: this.modelId, connected: this.connected,
      startedAt: this.startedAtMs ? new Date(this.startedAtMs).toISOString() : null,
      elapsedMs: this.startedAtMs ? Math.max(0, Date.now() - this.startedAtMs) : 0,
      maxDurationSec: this.maxDurationSec, audioChunksSent: this.audioChunksSent,
      framesSent: this.framesSent, textMessagesSent: this.textMessagesSent,
      interrupts: this.interrupts, lastError: this.lastError,
    };
  }
}
