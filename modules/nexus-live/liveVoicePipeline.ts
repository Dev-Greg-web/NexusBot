import { createHash } from 'node:crypto';
import { LocalWhisperStt } from './localWhisperStt.ts';
import { LocalWindowsTts } from './localWindowsTts.ts';
import { filterSttNoise } from './sttNoiseFilter.ts';
import { VadSegmenter } from './vadSegmenter.ts';
import { voiceLockService, type MaskedAudioResult, type VoiceLockVerifyResult } from './voiceLockService.ts';
import type { LiveVoicePipelineMetrics, SttResult, TtsSpeakResult, VadConfig, VadSegment, VoiceStatus } from './voiceTypes.ts';

export interface VoiceLockAdapter {
  isEnabled: () => boolean;
  isEnrolling?: () => boolean;
  getStatus?: () => { enrolled: boolean; threshold?: number };
  verify: (pcm16: Buffer, threshold?: number) => VoiceLockVerifyResult;
  maskNonOwnerAudio?: (pcm16: Buffer, threshold?: number) => MaskedAudioResult;
  onEnrolledSegment?: (segment: VadSegment) => void;
}

export interface LiveVoicePipelineOptions {
  vad?: VadSegmenter;
  vadConfig?: VadConfig;
  stt?: Pick<LocalWhisperStt, 'transcribe' | 'probe'>;
  tts?: Pick<LocalWindowsTts, 'speak' | 'interrupt' | 'isSpeaking'>;
  voiceLock?: VoiceLockAdapter;
  localStt?: boolean;
  localTts?: boolean;
  ttsVoice?: string;
  allowVoiceBargeIn?: boolean;
  postTtsCooldownMs?: number;
  onUtterance?: (text: string, stt: SttResult, segment: VadSegment) => Promise<string | void> | string | void;
  onInterruptThinking?: () => void;
  onStatus?: (status: VoiceStatus, detail?: string) => void;
  onMetrics?: (metrics: LiveVoicePipelineMetrics) => void;
  onVoiceLockRejected?: (info: { score: number; threshold: number; rmsPeak: number }) => void;
}

export class LiveVoicePipeline {
  private readonly vad: VadSegmenter;
  private readonly stt: Pick<LocalWhisperStt, 'transcribe' | 'probe'>;
  private readonly tts: Pick<LocalWindowsTts, 'speak' | 'interrupt' | 'isSpeaking'>;
  private readonly voiceLock: VoiceLockAdapter;
  private localStt: boolean;
  private localTts: boolean;
  private ttsVoice?: string;
  private readonly onUtterance?: LiveVoicePipelineOptions['onUtterance'];
  private readonly onInterruptThinking?: () => void;
  private readonly onStatus?: LiveVoicePipelineOptions['onStatus'];
  private readonly onMetrics?: LiveVoicePipelineOptions['onMetrics'];
  private readonly onVoiceLockRejected?: LiveVoicePipelineOptions['onVoiceLockRejected'];
  private readonly allowVoiceBargeIn: boolean;
  private readonly postTtsCooldownMs: number;
  private readonly rmsThreshold: number;

  private stopped = false;
  private ttsActive = false;
  private ttsMuteUntilMs = 0;
  private bargeInFrames = 0;
  private bargeInQuietFrames = 0;
  private bargeInChunks: Buffer[] = [];
  private bargeInBytes = 0;
  private bargeInInterrupted = false;
  private queueGeneration = 0;
  private activeUtteranceStartedAt = 0;
  private sttFatalCode: 'MISSING_BINARY' | 'MISSING_MODEL' | null = null;
  private activeSttAbort: AbortController | null = null;
  private chain: Promise<void> = Promise.resolve();
  private metrics: LiveVoicePipelineMetrics = {
    lastModelProcessingMs: null, lastTotalWaitMs: null, lastTtsLatencyMs: null,
    droppedSilenceSegments: 0, utterancesProcessed: 0, bargeIns: 0,
  };

  constructor(opts?: LiveVoicePipelineOptions) {
    this.vad = opts?.vad ?? new VadSegmenter(opts?.vadConfig);
    this.stt = opts?.stt ?? new LocalWhisperStt();
    this.tts = opts?.tts ?? new LocalWindowsTts({ voice: opts?.ttsVoice });
    this.voiceLock = opts?.voiceLock ?? {
      isEnabled: () => voiceLockService.isEnabled(),
      isEnrolling: () => voiceLockService.isEnrolling(),
      getStatus: () => voiceLockService.getStatus(),
      verify: (pcm, threshold) => voiceLockService.verify(pcm, threshold),
      maskNonOwnerAudio: (pcm, threshold) => voiceLockService.maskNonOwnerAudio(pcm, threshold),
    };
    this.localStt = opts?.localStt ?? true;
    this.localTts = opts?.localTts ?? true;
    this.ttsVoice = opts?.ttsVoice;
    this.onUtterance = opts?.onUtterance;
    this.onInterruptThinking = opts?.onInterruptThinking;
    this.onStatus = opts?.onStatus;
    this.onMetrics = opts?.onMetrics;
    this.onVoiceLockRejected = opts?.onVoiceLockRejected;
    this.allowVoiceBargeIn = opts?.allowVoiceBargeIn ?? false;
    this.postTtsCooldownMs = opts?.postTtsCooldownMs ?? 800;
    this.rmsThreshold = opts?.vadConfig?.rmsThreshold ?? 0.045;
  }

  updateConfig(patch: { localStt?: boolean; localTts?: boolean; ttsVoice?: string }): void {
    if (typeof patch.localStt === 'boolean') { if (patch.localStt && !this.localStt) this.sttFatalCode = null; this.localStt = patch.localStt; }
    if (typeof patch.localTts === 'boolean') this.localTts = patch.localTts;
    if (typeof patch.ttsVoice === 'string' && patch.ttsVoice.trim()) this.ttsVoice = patch.ttsVoice.trim();
  }

  resetSttError(): void { this.sttFatalCode = null; }

  /** Czyści zawieszony stan TTS (np. po resecie WebSocketu i utracie tts.ended). */
  resetTtsState(): void {
    this.ttsActive = false;
    this.ttsMuteUntilMs = 0;
    this.bargeInInterrupted = false;
    this.clearBargeInBuffer();
    this.tts.interrupt();
  }

  getMetrics(): LiveVoicePipelineMetrics {
    return { ...this.metrics, droppedSilenceSegments: this.vad.getStats().droppedSilenceSegments };
  }

  private clearBargeInBuffer(): void {
    this.bargeInFrames = 0;
    this.bargeInQuietFrames = 0;
    this.bargeInChunks = [];
    this.bargeInBytes = 0;
  }

  private computeChunkRms(buf: Buffer): number {
    const samples = Math.floor(buf.length / 2);
    if (samples === 0) return 0;
    let sumSq = 0;
    for (let i = 0; i < samples; i++) { const s = buf.readInt16LE(i * 2) / 32768; sumSq += s * s; }
    return Math.sqrt(sumSq / samples);
  }

  private acceptBargeIn(reason: string, nowMs: number): void {
    // Odrzuć 1. ramkę (często zawiera resztkę echa TTS) i zachowaj mowę użytkownika
    const preserved = this.bargeInChunks.slice(1);
    this.clearBargeInBuffer();
    this.bargeInInterrupted = true;
    this.ttsMuteUntilMs = 0;
    this.queueGeneration++;
    this.interrupt(reason);
    this.vad.reset();
    for (const c of preserved) this.vad.pushPcm(c, nowMs);
  }

  pushPcm(chunk: Buffer | Int16Array, nowMs = Date.now()): void {
    if (this.stopped) return;
    const ttsBusy = this.ttsActive || this.tts.isSpeaking() || nowMs < this.ttsMuteUntilMs;
    if (ttsBusy) {
      if (!this.allowVoiceBargeIn) { this.clearBargeInBuffer(); this.vad.reset(); return; }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      const rms = this.computeChunkRms(buf);
      const bargeInThreshold = Math.max(this.rmsThreshold * 1.6, 0.11);
      if (rms >= bargeInThreshold || (this.bargeInFrames > 0 && rms >= Math.max(this.rmsThreshold * 1.4, 0.065))) {
        this.bargeInQuietFrames = 0;
        this.bargeInFrames++;
        this.bargeInChunks.push(Buffer.from(buf));
        this.bargeInBytes += buf.length;
        if (this.bargeInFrames === 1) {
          console.info('[nexus-live] barge_in_trigger_attempt', JSON.stringify({ rms: Number(rms.toFixed(4)), threshold: Number(bargeInThreshold.toFixed(4)), frames: this.bargeInFrames, bufferedBytes: this.bargeInBytes }));
        }
        const vlStatus = this.voiceLock.getStatus?.();
        const vlActive = this.voiceLock.isEnabled() && Boolean(vlStatus?.enrolled);
        if (vlActive) {
          if (this.bargeInBytes >= 16384) {
            const bargeThreshold = Math.max(0.34, Number(((vlStatus?.threshold ?? 0.5) - 0.14).toFixed(4)));
            const check = this.voiceLock.verify(Buffer.concat(this.bargeInChunks), bargeThreshold);
            if (!check.allowed) this.clearBargeInBuffer();
            else this.acceptBargeIn('owner_voice', nowMs);
          }
        } else if (this.bargeInFrames >= 3 || this.bargeInBytes >= 9600) {
          this.acceptBargeIn('user_barge_in', nowMs);
        }
      } else if (this.bargeInFrames > 0) {
        this.bargeInQuietFrames++;
        this.bargeInChunks.push(Buffer.from(buf));
        this.bargeInBytes += buf.length;
        if (this.bargeInQuietFrames >= 3) this.clearBargeInBuffer();
      }
      return;
    }

    this.clearBargeInBuffer();
    const { segments, speechStarted } = this.vad.pushPcm(chunk, nowMs);
    this.metrics.droppedSilenceSegments = this.vad.getStats().droppedSilenceSegments;
    if (speechStarted) this.onStatus?.('listening');

    if (segments.length > 0) {
      const totalDurationMs = Math.round(segments.reduce((sum, s) => sum + s.durationMs, 0));
      const last = segments[segments.length - 1];
      this.logStage('voice_input_received', {
        segments: segments.length, durationMs: totalDurationMs, bytes: last.pcm.length,
        rmsPeak: Number(last.rmsPeak.toFixed(4)), startedAt: last.startedAt, endedAt: last.endedAt,
        pcmHash: createHash('sha1').update(last.pcm).digest('hex').slice(0, 10),
      });
      // Przetwarzaj zawsze najnowszą wypowiedź — przerwij wiszącą starą turę THINKING zamiast wyrzucać głos!
      this.enqueueSegment(last);
    }
    this.emitMetrics();
  }

  async flush(nowMs = Date.now()): Promise<void> {
    if (this.stopped) return;
    const seg = this.vad.flush(nowMs);
    this.metrics.droppedSilenceSegments = this.vad.getStats().droppedSilenceSegments;
    if (seg) this.enqueueSegment(seg);
    this.emitMetrics();
    await this.chain;
  }

  interrupt(reason = 'manual'): boolean {
    let interrupted = false;
    if (this.tts.interrupt()) { this.metrics.bargeIns++; interrupted = true; }
    if (this.activeSttAbort) { this.activeSttAbort.abort(); this.activeSttAbort = null; interrupted = true; }
    if (interrupted) { this.logStage('barge_in', { reason, status: 'interrupted' }); this.onStatus?.('listening', reason); this.emitMetrics(); }
    return interrupted;
  }

  cancelPending(reason = 'cancelled'): boolean {
    this.queueGeneration++;
    this.vad.reset();
    return this.interrupt(reason);
  }

  async speak(text: string, opts?: { voice?: string; rate?: number }): Promise<TtsSpeakResult> {
    if (this.stopped || !this.localTts || !text.trim()) {
      return { ok: true, voice: opts?.voice ?? this.ttsVoice ?? '', latencyMs: 0, durationMs: 0, interrupted: false };
    }
    this.ttsActive = true;
    this.vad.reset();
    this.onStatus?.('speaking');
    this.logStage('tts_input_received', { chars: text.length });
    try {
      const result = await this.tts.speak(text, { voice: opts?.voice ?? this.ttsVoice, rate: opts?.rate });
      this.logStage('tts_playback_completed', { chars: text.length, durationMs: result.durationMs, status: result.interrupted ? 'interrupted' : result.ok ? 'ok' : 'error' });
      if (result.latencyMs > 0) { this.metrics.lastTtsLatencyMs = result.latencyMs; this.emitMetrics(); }
      if (!this.stopped && !result.interrupted) this.onStatus?.(result.ok ? 'idle' : 'error', result.error);
      return result;
    } finally {
      this.ttsActive = false;
      if (!this.bargeInInterrupted) this.ttsMuteUntilMs = Date.now() + this.postTtsCooldownMs;
      this.bargeInInterrupted = false;
      this.vad.reset();
    }
  }

  async waitForIdle(): Promise<void> { await this.chain; }

  stop(): void {
    this.stopped = true;
    this.queueGeneration++;
    if (this.activeSttAbort) { this.activeSttAbort.abort(); this.activeSttAbort = null; }
    this.ttsActive = false;
    this.tts.interrupt();
    this.vad.reset();
    this.onStatus?.('idle');
  }

  private enqueueSegment(segment: VadSegment): void {
    const gen = this.queueGeneration;
    this.chain = this.chain
      .then(() => this.processSegment(segment, gen))
      .catch((err) => { if (!this.stopped) this.onStatus?.('error', err instanceof Error ? err.message : String(err)); });
  }

  private async processSegment(segment: VadSegment, gen: number): Promise<void> {
    if (this.stopped || gen !== this.queueGeneration || !this.localStt || this.sttFatalCode) return;
    if (this.voiceLock.isEnrolling?.()) {
      if (segment.durationMs >= 1000) this.voiceLock.onEnrolledSegment?.(segment);
      this.onStatus?.('idle');
      return;
    }
    let pcmForStt = segment.pcm;
    if (this.voiceLock.isEnabled()) {
      const vlStatus = this.voiceLock.getStatus?.();
      if (this.voiceLock.maskNonOwnerAudio && vlStatus?.enrolled) {
        const masked = this.voiceLock.maskNonOwnerAudio(segment.pcm, vlStatus.threshold);
        if (!masked.ok) {
          if (segment.rmsPeak >= 0.09) this.onVoiceLockRejected?.({ score: masked.maxScore, threshold: vlStatus.threshold ?? 0.5, rmsPeak: segment.rmsPeak });
          this.onStatus?.('idle'); this.emitMetrics(); return;
        }
        pcmForStt = masked.pcm;
      } else {
        const check = this.voiceLock.verify(segment.pcm);
        if (check.enrolled && !check.allowed) {
          if (segment.rmsPeak >= 0.09) this.onVoiceLockRejected?.({ score: check.score, threshold: check.threshold, rmsPeak: segment.rmsPeak });
          this.onStatus?.('idle'); this.emitMetrics(); return;
        }
      }
    }

    const ac = new AbortController();
    this.activeSttAbort = ac;
    this.onStatus?.('transcribing');
    const stt = await this.stt.transcribe(pcmForStt, { language: 'pl', signal: ac.signal });
    if (this.activeSttAbort === ac) this.activeSttAbort = null;
    if (this.stopped || gen !== this.queueGeneration) return;

    this.metrics.lastModelProcessingMs = stt.modelProcessingMs;
    this.metrics.lastTotalWaitMs = stt.totalWaitMs;
    if (!stt.ok) {
      if (stt.errorCode === 'MISSING_BINARY') { this.sttFatalCode = 'MISSING_BINARY'; this.onStatus?.('missing_binary', stt.error); }
      else if (stt.errorCode === 'MISSING_MODEL') { this.sttFatalCode = 'MISSING_MODEL'; this.onStatus?.('missing_model', stt.error); }
      else if (stt.errorCode === 'CANCELLED') this.onStatus?.('listening');
      else this.onStatus?.('error', stt.error);
      this.emitMetrics();
      return;
    }

    const filtered = filterSttNoise(stt.text, segment.rmsPeak);
    if (filtered.ignored) {
      this.logStage('stt_noise_ignored', { rawChars: stt.text.length, reason: filtered.reason ?? 'noise', rmsPeak: Number(segment.rmsPeak.toFixed(4)) });
      this.onStatus?.('idle'); this.emitMetrics(); return;
    }
    const transcript = filtered.text;
    this.logStage('stt_final', { chars: transcript.length, durationMs: stt.modelProcessingMs, status: 'ok' });

    if (this.activeUtteranceStartedAt > 0 && Date.now() - this.activeUtteranceStartedAt > 1500) {
      this.onInterruptThinking?.();
      this.logStage('thinking_interrupted_by_voice', { waitedMs: Date.now() - this.activeUtteranceStartedAt });
    }

    this.metrics.utterancesProcessed++;
    this.emitMetrics();
    this.activeUtteranceStartedAt = Date.now();
    try {
      const reply = await this.onUtterance?.(transcript, stt, segment);
      if (this.stopped || gen !== this.queueGeneration) return;
      if (typeof reply === 'string' && reply.trim()) await this.speak(reply);
      else if (!this.tts.isSpeaking()) this.onStatus?.('idle');
    } finally {
      this.activeUtteranceStartedAt = 0;
    }
  }

  private emitMetrics(): void { this.onMetrics?.(this.getMetrics()); }
  private logStage(stage: string, data: Record<string, string | number | boolean>): void { console.info(`[nexus-live] ${stage}`, JSON.stringify(data)); }
}
