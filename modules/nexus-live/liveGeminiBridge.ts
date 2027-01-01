import { randomUUID } from 'node:crypto';
import { GeminiLiveAdapter, DEFAULT_GEMINI_LIVE_MODEL } from './geminiLiveAdapter.ts';
import { tryExecuteFastLiveIntent } from './liveFastIntent.ts';
import { executeLiveInstantAction } from './liveInstantActions.ts';
import { VOICE_SYSTEM_PROMPT } from './livePromptAndHelpers.ts';
import type { LiveSessionManager } from './liveSessionManager.ts';
import type { GeminiLiveModelId, LiveWsServerMessage } from './liveTypes.ts';
import type { RealtimeProviderEvent } from './realtimeProviderAdapter.ts';

export const GEMINI_LIVE_FUNCTION_DECLARATIONS: Array<Record<string, unknown>> = [
  {
    name: 'nexus_open_app',
    description: 'Otwiera lokalną aplikację na komputerze użytkownika (np. notepad, calc, chrome, vscode).',
    parameters: {
      type: 'OBJECT',
      properties: { app: { type: 'STRING', description: 'Nazwa aplikacji do uruchomienia.' } },
      required: ['app'],
    },
  },
  {
    name: 'nexus_run_polish_command',
    description: 'Wykonuje lokalną polską komendę systemową lub przeglądarkową (np. otwórz NotebookLM, zamknij kartę, podgłośnij).',
    parameters: {
      type: 'OBJECT',
      properties: { command: { type: 'STRING', description: 'Treść polskiej komendy do wykonania.' } },
      required: ['command'],
    },
  },
];

export function isGeminiLiveMode(mode?: string): boolean {
  return mode === 'gemini_live_1' || mode === 'gemini_live_duplex_1';
}

export function resolveGeminiModelForMode(mode?: string, override?: GeminiLiveModelId): GeminiLiveModelId {
  if (override === 'gemini-live-1' || override === 'gemini-live-duplex-1' || override === 'gemini-4-live') {
    return override;
  }
  return mode === 'gemini_live_duplex_1' ? 'gemini-live-duplex-1' : DEFAULT_GEMINI_LIVE_MODEL;
}

export function parseSampleRateFromMime(mimeType: string, fallback = 24_000): number {
  const m = mimeType.match(/rate\s*=\s*(\d{4,6})/i);
  if (!m) return fallback;
  const parsed = Number.parseInt(m[1], 10);
  return Number.isFinite(parsed) && parsed >= 8_000 && parsed <= 48_000 ? parsed : fallback;
}

const GEMINI_LIVE_SYSTEM_ADDON =
  'Masz pełny dostęp do lokalnych narzędzi NEXUS (pliki, ekran, zrzuty ekranu, bateria, status PC, terminal, Git, przeglądarka Chrome, aplikacje Windows). Zawsze wywołuj zadeklarowane narzędzia — NIGDY z góry nie mów „nie mam dostępu do urządzenia/plików/baterii/terminala”.';

export class LiveGeminiBridge {
  private adapter: GeminiLiveAdapter | null = null;
  private activeModelId: string | null = null;
  private activePlaybackId: string | null = null;
  private inputBuffer = '';
  private outputBuffer = '';
  private suppressModelTurn = false;
  private lastFastCommandKey = '';
  private lastFastCommandAt = 0;
  private fastIntentTimer: ReturnType<typeof setTimeout> | null = null;
  private fastIntentEpoch = 0;
  private connecting: Promise<boolean> | null = null;

  private clearFastIntentTimer(): void {
    this.fastIntentEpoch += 1;
    if (this.fastIntentTimer) { clearTimeout(this.fastIntentTimer); this.fastIntentTimer = null; }
  }

  constructor(private readonly deps: {
    createAdapter?: () => GeminiLiveAdapter;
    runFastIntent?: typeof tryExecuteFastLiveIntent;
    runInstantAction?: typeof executeLiveInstantAction;
  } = {}) {}

  isConnected(): boolean {
    return Boolean(this.adapter?.getTelemetry().connected);
  }

  getActiveModelId(): string | null {
    return this.activeModelId;
  }

  async ensureConnected(
    manager: LiveSessionManager,
    broadcast: (msg: LiveWsServerMessage) => void,
  ): Promise<boolean> {
    const snap = manager.getSnapshot();
    const targetModel = resolveGeminiModelForMode(snap.config.conversationMode, snap.config.geminiLiveModel);
    if (this.adapter?.getTelemetry().connected && this.activeModelId === targetModel) {
      return true;
    }
    if (this.connecting) return this.connecting;

    this.connecting = (async () => {
      await this.disconnect('switching_model');
      const adapter = this.deps.createAdapter?.() ?? new GeminiLiveAdapter();
      this.adapter = adapter;
      this.activeModelId = targetModel;
      this.inputBuffer = '';
      this.outputBuffer = '';
      this.activePlaybackId = randomUUID();

      const languageCode = targetModel === 'gemini-live-duplex-1' ? undefined : 'pl-PL';
      broadcast({ type: 'status.detail', mode: 'THINKING', detail: `Łączę z ${targetModel}…` });
      try {
        await adapter.connect({
          config: { ...snap.config, geminiLiveOptIn: true },
          modelId: targetModel,
          languageCode,
          currentSessionSpendUsd: snap.estimatedSpendUsd,
          systemInstruction: `${VOICE_SYSTEM_PROMPT}\n\n${GEMINI_LIVE_SYSTEM_ADDON}`,
          functionDeclarations: GEMINI_LIVE_FUNCTION_DECLARATIONS,
          onEvent: (evt) => this.handleAdapterEvent(evt, manager, broadcast),
        });
        manager.setActiveModel('gemini', targetModel);
        broadcast({ type: 'session.snapshot', snapshot: manager.getSnapshot() });
        broadcast({ type: 'status.detail', mode: 'LISTENING', detail: `Słucham (${targetModel})…` });
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Nie udało się połączyć z Gemini Live.';
        this.adapter = null;
        this.activeModelId = null;
        broadcast({ type: 'error', code: 'GEMINI_LIVE_CONNECT_FAILED', message });
        broadcast({ type: 'status.detail', mode: 'ERROR', detail: message });
        return false;
      } finally {
        this.connecting = null;
      }
    })();

    return this.connecting;
  }

  async sendAudioPcm(dataBase64: string, sampleRate = 16_000): Promise<boolean> {
    if (!this.adapter?.getTelemetry().connected) return false;
    try {
      await this.adapter.sendAudio(dataBase64, sampleRate);
      return true;
    } catch {
      return false;
    }
  }

  async sendText(text: string): Promise<boolean> {
    if (!this.adapter?.getTelemetry().connected) return false;
    try {
      await this.adapter.sendText(text);
      return true;
    } catch {
      return false;
    }
  }

  interrupt(broadcast: (msg: LiveWsServerMessage) => void): void {
    this.clearFastIntentTimer(); this.activePlaybackId = randomUUID(); this.outputBuffer = ''; this.suppressModelTurn = false;
    broadcast({ type: 'tts.stop' }); broadcast({ type: 'status.detail', mode: 'LISTENING', detail: 'Słucham…' });
  }

  async disconnect(reason = 'mode_switch'): Promise<void> {
    this.clearFastIntentTimer(); const a = this.adapter; this.adapter = null; this.activeModelId = null;
    this.inputBuffer = ''; this.outputBuffer = ''; this.suppressModelTurn = false;
    if (a) await a.disconnect(reason);
  }

  private handleAdapterEvent(
    evt: RealtimeProviderEvent,
    manager: LiveSessionManager,
    broadcast: (msg: LiveWsServerMessage) => void,
  ): void {
    if (evt.type === 'audio.delta') {
      if (this.suppressModelTurn) return;
      if (!this.activePlaybackId) this.activePlaybackId = randomUUID();
      const sampleRate = parseSampleRateFromMime(evt.mimeType, 24_000);
      manager.setVoiceStatus('speaking');
      broadcast({ type: 'tts.audio_pcm', playbackId: this.activePlaybackId, sampleRate, dataBase64: evt.dataBase64 });
      broadcast({ type: 'status.detail', mode: 'SPEAKING', detail: 'Mówię (kliknij lub mów, aby przerwać)' });
      return;
    }
    if (evt.type === 'interrupted') {
      this.clearFastIntentTimer(); this.activePlaybackId = randomUUID(); this.outputBuffer = ''; this.suppressModelTurn = false;
      manager.setVoiceStatus('listening');
      broadcast({ type: 'tts.stop' });
      broadcast({ type: 'status.detail', mode: 'LISTENING', detail: 'Słucham…' });
      return;
    }
    if (evt.type === 'input.transcript') {
      if (this.inputBuffer.length === 0) this.suppressModelTurn = false;
      this.inputBuffer = `${this.inputBuffer}${evt.text}`;
      const snapText = this.inputBuffer.trim();
      if (snapText) {
        broadcast({ type: 'transcript', entry: manager.addTranscript({ role: 'user', source: 'voice', text: snapText, final: false }) });
        this.clearFastIntentTimer();
        const epoch = this.fastIntentEpoch;
        this.fastIntentTimer = setTimeout(() => { this.fastIntentTimer = null; void this.maybeRunLocalFastIntent(snapText, manager, broadcast, epoch); }, 280);
      }
      return;
    }
    if (evt.type === 'text.delta' || (evt as { type: string }).type === 'output.transcript') {
      if (this.suppressModelTurn) return;
      this.outputBuffer += (evt as { text?: string }).text ?? '';
      broadcast({ type: 'assistant.delta', text: this.outputBuffer, replace: true });
      return;
    }
    if (evt.type === 'turn.complete') {
      this.clearFastIntentTimer();
      if (!this.suppressModelTurn && this.outputBuffer.trim()) {
        const entry = manager.addTranscript({
          role: 'assistant', source: 'voice', text: this.outputBuffer.trim(),
          final: true, provider: 'gemini', modelId: this.activeModelId ?? DEFAULT_GEMINI_LIVE_MODEL,
        });
        broadcast({ type: 'transcript', entry });
        broadcast({
          type: 'assistant.done', provider: 'gemini',
          modelId: this.activeModelId ?? DEFAULT_GEMINI_LIVE_MODEL,
          estimatedSpendUsd: manager.getSnapshot().estimatedSpendUsd,
        });
      }
      this.inputBuffer = '';
      this.outputBuffer = '';
      this.suppressModelTurn = false;
      this.activePlaybackId = randomUUID();
      manager.setVoiceStatus('listening');
      broadcast({ type: 'status.detail', mode: 'LISTENING', detail: 'Słucham…' });
      return;
    }
    if (evt.type === 'tool.call') {
      void this.handleToolCall(evt.id, evt.name, evt.args, manager, broadcast);
      return;
    }
    if (evt.type === 'error') {
      broadcast({ type: 'error', code: evt.code, message: evt.message });
      return;
    }
    if (evt.type === 'disconnected') {
      broadcast({ type: 'tts.stop' });
      manager.setVoiceStatus('idle');
    }
  }

  private async maybeRunLocalFastIntent(
    text: string,
    manager: LiveSessionManager,
    broadcast: (msg: LiveWsServerMessage) => void,
    epoch = this.fastIntentEpoch,
  ): Promise<void> {
    const key = text.toLowerCase().trim();
    if (!key || (key === this.lastFastCommandKey && Date.now() - this.lastFastCommandAt < 3500)) return;
    const runner = this.deps.runFastIntent ?? tryExecuteFastLiveIntent;
    const res = await runner(text);
    if (epoch !== this.fastIntentEpoch || !res) return;
    // Pośredni błąd z retriableByAi: true — NIE pokazujemy karty Błąd: w UI; oddajemy turę do AI.
    if (!res.ok && res.retriableByAi) return;

    this.lastFastCommandKey = key;
    this.lastFastCommandAt = Date.now();
    this.suppressModelTurn = true;
    this.outputBuffer = '';
    this.activePlaybackId = randomUUID();
    broadcast({ type: 'tts.stop' });
    broadcast({ type: 'status.detail', mode: 'EXECUTING', detail: `Wykonuję: ${res.spoken}` });
    broadcast({ type: 'transcript', entry: manager.addTranscript({ role: 'system', source: 'tool', text: res.summary, final: true }) });
    broadcast({
      type: 'transcript',
      entry: manager.addTranscript({ role: 'assistant', source: 'voice', text: res.spoken, final: true, provider: 'openrouter', modelId: 'fast-intent' }),
    });
    broadcast({ type: 'assistant.done', provider: 'openrouter', modelId: 'fast-intent', estimatedSpendUsd: manager.getSnapshot().estimatedSpendUsd });
  }

  private async handleToolCall(
    id: string,
    name: string,
    args: Record<string, unknown>,
    manager: LiveSessionManager,
    broadcast: (msg: LiveWsServerMessage) => void,
  ): Promise<void> {
    broadcast({ type: 'status.detail', mode: 'EXECUTING', detail: `Wykonuję: ${name}…` });
    let result: Record<string, unknown> = { ok: false, summary: 'Nieznane narzędzie.' };
    if (name === 'nexus_open_app' && typeof args.app === 'string') {
      const act = (this.deps.runInstantAction ?? executeLiveInstantAction)({ action: 'open_app', app: args.app });
      result = { ok: act.ok, summary: act.summary };
    } else if (name === 'nexus_run_polish_command' && typeof args.command === 'string') {
      const fast = await (this.deps.runFastIntent ?? tryExecuteFastLiveIntent)(args.command);
      result = fast ? { ok: fast.ok, summary: fast.summary } : { ok: false, summary: 'Nie dopasowano komendy.' };
    }
    broadcast({
      type: 'transcript',
      entry: manager.addTranscript({ role: 'system', source: 'tool', text: String(result.summary ?? name), final: true }),
    });
    try {
      await this.adapter?.sendToolResponse?.([{ id, name, response: result }]);
    } catch { /* ignore if socket closed */ }
  }
}
