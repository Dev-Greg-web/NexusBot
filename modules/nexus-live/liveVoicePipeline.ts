import { createHash } from 'node:crypto';
import {
  BARGE_IN_MIN_FRAMES, BARGE_IN_RMS_THRESHOLD, computeChunkRms,
  evaluateVoiceLockForSegment, SPEAKING_WATCHDOG_MS, THINKING_WATCHDOG_MS,
  TRANSCRIBING_WATCHDOG_MS, type LiveVoicePipelineOptions, type VoiceLockAdapter,
} from './livePipelineHelpers.ts';
import { LocalWhisperStt } from './localWhisperStt.ts';
import { LocalWindowsTts } from './localWindowsTts.ts';
import { evaluateSttConfidence, filterSttNoise } from './sttNoiseFilter.ts';
import { VadSegmenter } from './vadSegmenter.ts';
import { voiceLockService } from './voiceLockService.ts';
import {
  LOW_CONFIDENCE_SPEECH_REPLY, type LiveVoicePipelineMetrics,
  type TtsSpeakResult, type VadSegment,
} from './voiceTypes.ts';

export {
  BARGE_IN_MIN_FRAMES, BARGE_IN_RMS_THRESHOLD, SPEAKING_WATCHDOG_MS,
  THINKING_WATCHDOG_MS, TRANSCRIBING_WATCHDOG_MS,
  type LiveVoicePipelineOptions, type VoiceLockAdapter,
} from './livePipelineHelpers.ts';

export class LiveVoicePipeline {
  private readonly vad: VadSegmenter;
  private readonly stt: Pick<LocalWhisperStt, 'transcribe' | 'probe'>;
  private readonly tts: Pick<LocalWindowsTts, 'speak' | 'interrupt' | 'isSpeaking'>;
  private readonly voiceLock: VoiceLockAdapter;
  private localStt: boolean;
  private localTts: boolean;
  private ttsVoice?: string;
  private readonly onUtterance?: LiveVoicePipelineOptions['onUtterance'];
  private readonly onLowConfidence?: LiveVoicePipelineOptions['onLowConfidence'];
  private readonly onInterruptThinking?: LiveVoicePipelineOptions['onInterruptThinking'];
  private readonly onStatus?: LiveVoicePipelineOptions['onStatus'];
  private readonly onMetrics?: LiveVoicePipelineOptions['onMetrics'];
  private readonly onVoiceLockRejected?: LiveVoicePipelineOptions['onVoiceLockRejected'];
  private readonly allowVoiceBargeIn: boolean;
  private readonly postTtsCooldownMs: number;
  private readonly transcribingTimeoutMs: number;
  private readonly thinkingTimeoutMs: number;
  private readonly speakingTimeoutMs: number;

  private stopped = false;
  private ttsActive = false;
  private turnStage: 'idle' | 'transcribing' | 'thinking' | 'speaking' = 'idle';
  private ttsMuteUntilMs = 0;
  private bargeInFrames = 0;
  private bargeInQuietFrames = 0;
  private bargeInChunks: Buffer[] = [];
  private bargeInBytes = 0;
  private bargeInInterrupted = false;
  private turnGeneration = 0;
  private sttFatalCode: 'MISSING_BINARY' | 'MISSING_MODEL' | null = null;
  private activeTurnAbort: AbortController | null = null;
  private activeWatchdog: ReturnType<typeof setTimeout> | null = null;
  private activeTask: Promise<void> = Promise.resolve();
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
      verify: (pcm, t) => voiceLockService.verify(pcm, t),
      maskNonOwnerAudio: (pcm, t) => voiceLockService.maskNonOwnerAudio(pcm, t),
    };
    this.localStt = opts?.localStt ?? true;
    this.localTts = opts?.localTts ?? true;
    this.ttsVoice = opts?.ttsVoice;
    this.onUtterance = opts?.onUtterance;
    this.onLowConfidence = opts?.onLowConfidence;
    this.onInterruptThinking = opts?.onInterruptThinking;
    this.onStatus = opts?.onStatus;
    this.onMetrics = opts?.onMetrics;
    this.onVoiceLockRejected = opts?.onVoiceLockRejected;
    this.allowVoiceBargeIn = opts?.allowVoiceBargeIn ?? true;
    this.postTtsCooldownMs = opts?.postTtsCooldownMs ?? 220;
    this.transcribingTimeoutMs = opts?.transcribingTimeoutMs ?? TRANSCRIBING_WATCHDOG_MS;
    this.thinkingTimeoutMs = opts?.thinkingTimeoutMs ?? THINKING_WATCHDOG_MS;
    this.speakingTimeoutMs = opts?.speakingTimeoutMs ?? SPEAKING_WATCHDOG_MS;
  }

  updateConfig(patch: { localStt?: boolean; localTts?: boolean; ttsVoice?: string }): void {
    if (typeof patch.localStt === 'boolean') { if (patch.localStt && !this.localStt) this.sttFatalCode = null; this.localStt = patch.localStt; }
    if (typeof patch.localTts === 'boolean') this.localTts = patch.localTts;
    if (typeof patch.ttsVoice === 'string' && patch.ttsVoice.trim()) this.ttsVoice = patch.ttsVoice.trim();
  }

  resetSttError(): void { this.sttFatalCode = null; }
  getMetrics(): LiveVoicePipelineMetrics { return { ...this.metrics, droppedSilenceSegments: this.vad.getStats().droppedSilenceSegments }; }
  async waitForIdle(): Promise<void> { await this.activeTask; }

  resetTtsState(): void {
    this.clearWatchdog(); this.ttsActive = false; this.turnStage = 'idle';
    this.ttsMuteUntilMs = 0; this.bargeInInterrupted = false; this.clearBargeInBuffer(); this.tts.interrupt();
  }

  private clearBargeInBuffer(): void { this.bargeInFrames = 0; this.bargeInQuietFrames = 0; this.bargeInChunks = []; this.bargeInBytes = 0; }
  private clearWatchdog(): void { if (this.activeWatchdog) { clearTimeout(this.activeWatchdog); this.activeWatchdog = null; } }

  extendThinkingWatchdog(ms = 25_000): boolean {
    if (this.stopped || this.turnStage !== 'thinking') return false;
    this.armWatchdog('thinking', Math.max(1000, ms), this.turnGeneration);
    return true;
  }

  private armWatchdog(stage: 'transcribing' | 'thinking' | 'speaking', timeoutMs: number, gen: number): void {
    this.clearWatchdog();
    this.activeWatchdog = setTimeout(() => {
      if (this.stopped || gen !== this.turnGeneration) return;
      const label = stage === 'transcribing' ? 'Rozpoznawanie mowy' : stage === 'thinking' ? 'Odpowiedź modelu' : 'Odtwarzanie mowy';
      this.logStage('watchdog_timeout', { stage, timeoutMs });
      this.turnGeneration++; this.clearBargeInBuffer();
      if (this.activeTurnAbort) { this.activeTurnAbort.abort(); this.activeTurnAbort = null; }
      this.onInterruptThinking?.(`watchdog:${stage}`);
      this.ttsActive = false; this.turnStage = 'idle'; this.ttsMuteUntilMs = 0;
      this.tts.interrupt(); this.vad.reset();
      this.onStatus?.('error', `Przekroczono limit czasu (${Math.round(timeoutMs / 1000)} s): ${label}. Wracam do nasłuchiwania.`);
      this.onStatus?.('listening', 'watchdog_reset');
    }, timeoutMs);
    this.activeWatchdog.unref?.();
  }

  private acceptBargeIn(reason: string, nowMs: number): void {
    const preserved = this.bargeInChunks.slice();
    this.clearBargeInBuffer(); this.bargeInInterrupted = true; this.ttsMuteUntilMs = 0;
    this.preempt(reason); this.vad.reset();
    for (const c of preserved) this.vad.pushPcm(c, nowMs);
  }

  pushPcm(chunk: Buffer | Int16Array, nowMs = Date.now()): void {
    if (this.stopped) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    const inCooldown = !this.ttsActive && !this.tts.isSpeaking() && this.turnStage === 'idle' && nowMs < this.ttsMuteUntilMs;
    const busy = this.ttsActive || this.tts.isSpeaking() || inCooldown || this.turnStage !== 'idle';
    if (busy) {
      if (inCooldown) this.vad.bufferPreRoll(buf);
      if (!this.allowVoiceBargeIn) { this.clearBargeInBuffer(); return; }
      const rms = computeChunkRms(buf);
      if (rms >= BARGE_IN_RMS_THRESHOLD) {
        this.bargeInQuietFrames = 0; this.bargeInFrames++;
        this.bargeInChunks.push(Buffer.from(buf)); this.bargeInBytes += buf.length;
        const vlStatus = this.voiceLock.getStatus?.();
        if (this.voiceLock.isEnabled() && Boolean(vlStatus?.enrolled)) {
          if (this.bargeInBytes >= 16384) {
            const check = this.voiceLock.verify(Buffer.concat(this.bargeInChunks), Math.max(0.34, Number(((vlStatus?.threshold ?? 0.5) - 0.14).toFixed(4))));
            if (!check.allowed) this.clearBargeInBuffer();
            else this.acceptBargeIn('owner_voice', nowMs);
          }
        } else if (this.bargeInFrames >= BARGE_IN_MIN_FRAMES) {
          this.acceptBargeIn('user_barge_in', nowMs);
        }
      } else if (this.bargeInFrames > 0) {
        this.bargeInQuietFrames++; this.bargeInChunks.push(Buffer.from(buf)); this.bargeInBytes += buf.length;
        if (this.bargeInQuietFrames >= 3) this.clearBargeInBuffer();
      }
      return;
    }

    this.clearBargeInBuffer();
    const { segments, speechStarted } = this.vad.pushPcm(chunk, nowMs);
    this.metrics.droppedSilenceSegments = this.vad.getStats().droppedSilenceSegments;
    if (speechStarted) this.onStatus?.('listening');
    if (segments.length > 0) {
      const last = segments[segments.length - 1];
      this.logStage('voice_input_received', { durationMs: Math.round(last.durationMs), rmsPeak: Number(last.rmsPeak.toFixed(4)), hash: createHash('sha1').update(last.pcm).digest('hex').slice(0, 8) });
      this.startSegmentTurn(last);
    }
    this.emitMetrics();
  }

  async flush(nowMs = Date.now()): Promise<void> {
    if (this.stopped) return;
    const seg = this.vad.flush(nowMs);
    this.metrics.droppedSilenceSegments = this.vad.getStats().droppedSilenceSegments;
    if (seg) this.startSegmentTurn(seg);
    this.emitMetrics();
    await this.activeTask;
  }

  interrupt(reason = 'manual'): boolean {
    let interrupted = false;
    this.clearWatchdog();
    if (this.tts.interrupt()) { this.metrics.bargeIns++; interrupted = true; }
    if (this.ttsActive) { this.ttsActive = false; interrupted = true; }
    if (this.activeTurnAbort) { if (!this.activeTurnAbort.signal.aborted) this.activeTurnAbort.abort(); this.activeTurnAbort = null; interrupted = true; }
    if (this.turnStage !== 'idle') { this.turnStage = 'idle'; this.onInterruptThinking?.(reason); interrupted = true; }
    if (interrupted) { this.logStage('barge_in', { reason, status: 'interrupted' }); this.onStatus?.('listening', reason); this.emitMetrics(); }
    return interrupted;
  }

  preempt(reason = 'preempted'): boolean { this.turnGeneration++; return this.interrupt(reason); }
  cancelPending(reason = 'cancelled'): boolean { this.turnGeneration++; this.clearBargeInBuffer(); this.vad.reset(); return this.interrupt(reason); }

  async speak(text: string, opts?: { voice?: string; rate?: number }): Promise<TtsSpeakResult> {
    if (this.stopped || !this.localTts || !text.trim()) return { ok: true, voice: opts?.voice ?? this.ttsVoice ?? '', latencyMs: 0, durationMs: 0, interrupted: false };
    const gen = this.turnGeneration;
    this.ttsActive = true; this.turnStage = 'speaking'; this.vad.reset();
    this.onStatus?.('speaking'); this.armWatchdog('speaking', this.speakingTimeoutMs, gen);
    try {
      const result = await this.tts.speak(text, { voice: opts?.voice ?? this.ttsVoice, rate: opts?.rate });
      if (result.latencyMs > 0) { this.metrics.lastTtsLatencyMs = result.latencyMs; this.emitMetrics(); }
      if (!this.stopped && gen === this.turnGeneration && !result.interrupted) this.onStatus?.(result.ok ? 'listening' : 'error', result.error);
      return result;
    } finally {
      if (gen === this.turnGeneration) {
        this.clearWatchdog(); this.ttsActive = false; this.turnStage = 'idle';
        if (!this.bargeInInterrupted) this.ttsMuteUntilMs = Date.now() + this.postTtsCooldownMs;
        this.bargeInInterrupted = false; this.vad.reset();
      }
    }
  }

  stop(): void {
    this.stopped = true; this.turnGeneration++; this.clearWatchdog();
    if (this.activeTurnAbort) { this.activeTurnAbort.abort(); this.activeTurnAbort = null; }
    this.ttsActive = false; this.turnStage = 'idle'; this.tts.interrupt(); this.vad.reset(); this.onStatus?.('idle');
  }

  private startSegmentTurn(segment: VadSegment): void {
    this.preempt('superseded_by_new_speech');
    const gen = this.turnGeneration;
    const ac = new AbortController();
    this.activeTurnAbort = ac;
    this.activeTask = this.processSegment(segment, gen, ac)
      .catch((err) => { if (!this.stopped && gen === this.turnGeneration) this.onStatus?.('error', err instanceof Error ? err.message : String(err)); })
      .finally(() => {
        if (this.activeTurnAbort === ac) this.activeTurnAbort = null;
        if (gen === this.turnGeneration && !this.ttsActive) { this.clearWatchdog(); this.turnStage = 'idle'; }
      });
  }

  private async processSegment(segment: VadSegment, gen: number, ac: AbortController): Promise<void> {
    if (this.stopped || gen !== this.turnGeneration || !this.localStt || this.sttFatalCode) return;
    if (this.voiceLock.isEnrolling?.()) {
      if (segment.durationMs >= 1000) this.voiceLock.onEnrolledSegment?.(segment);
      this.onStatus?.('listening'); return;
    }
    const vl = evaluateVoiceLockForSegment(this.voiceLock, segment, this.onVoiceLockRejected);
    if (!vl.allowed) { this.onStatus?.('listening'); this.emitMetrics(); return; }

    this.turnStage = 'transcribing'; this.onStatus?.('transcribing');
    this.armWatchdog('transcribing', this.transcribingTimeoutMs, gen);
    const stt = await this.stt.transcribe(vl.pcm, { language: 'pl', signal: ac.signal });
    if (this.stopped || gen !== this.turnGeneration || ac.signal.aborted) return;

    this.metrics.lastModelProcessingMs = stt.modelProcessingMs; this.metrics.lastTotalWaitMs = stt.totalWaitMs;
    if (!stt.ok) {
      this.clearWatchdog();
      if (stt.errorCode === 'MISSING_BINARY') { this.sttFatalCode = 'MISSING_BINARY'; this.onStatus?.('missing_binary', stt.error); }
      else if (stt.errorCode === 'MISSING_MODEL') { this.sttFatalCode = 'MISSING_MODEL'; this.onStatus?.('missing_model', stt.error); }
      else if (stt.errorCode === 'CANCELLED') this.onStatus?.('listening');
      else this.onStatus?.('error', stt.error);
      this.emitMetrics(); return;
    }

    const confidence = evaluateSttConfidence({
      text: stt.text, rmsPeak: segment.rmsPeak, durationMs: segment.durationMs,
      lowConfidence: stt.lowConfidence, noSpeechProb: stt.noSpeechProb, avgLogprob: stt.avgLogprob,
    });
    if (confidence.lowConfidence) {
      this.clearWatchdog();
      if (confidence.action === 'ignore_silent') { this.onStatus?.('listening'); this.emitMetrics(); return; }
      this.onLowConfidence?.({ reason: confidence.reason ?? 'low_confidence', rmsPeak: segment.rmsPeak, durationMs: segment.durationMs, reply: LOW_CONFIDENCE_SPEECH_REPLY });
      if (this.localTts) await this.speak(LOW_CONFIDENCE_SPEECH_REPLY);
      else this.onStatus?.('listening');
      this.emitMetrics(); return;
    }

    const filtered = filterSttNoise(stt.text, segment.rmsPeak);
    if (filtered.ignored) { this.clearWatchdog(); this.onStatus?.('listening'); this.emitMetrics(); return; }

    this.metrics.utterancesProcessed++; this.emitMetrics();
    this.turnStage = 'thinking'; this.armWatchdog('thinking', this.thinkingTimeoutMs, gen);
    const reply = await this.onUtterance?.(filtered.text, stt, segment, ac.signal);
    if (this.stopped || gen !== this.turnGeneration || ac.signal.aborted) return;
    if (typeof reply === 'string' && reply.trim()) await this.speak(reply);
    else if (!this.tts.isSpeaking()) { this.clearWatchdog(); this.onStatus?.('listening'); }
  }

  private emitMetrics(): void { this.onMetrics?.(this.getMetrics()); }
  private logStage(stage: string, data: Record<string, string | number | boolean>): void {
    console.info(`[nexus-live] ${stage}`, JSON.stringify(data));
  }
}
