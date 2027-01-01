import type WebSocket from 'ws';
import { computerUseService } from '../computer-use/computerUseService.ts';
import { subscribeTaskEvents } from '../../shared/event-hub/eventHub.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { resetLiveContextState } from './liveContextState.ts';
import { isGeminiLiveMode, LiveGeminiBridge } from './liveGeminiBridge.ts';
import { handoffLiveToOrchestrator } from './liveOrchestratorHandoff.ts';
import { GREETING_TEXT } from './livePromptAndHelpers.ts';
import type { LiveSessionManager } from './liveSessionManager.ts';
import type { LiveWsClientMessage, LiveWsServerMessage } from './liveTypes.ts';
import { processVoiceUtterance } from './liveUtteranceHandler.ts';
import { LiveVoicePipeline } from './liveVoicePipeline.ts';
import {
  buildNaturalTaskAlert,
  createLiveTtsBundle,
  enrichSnapshotWithVoiceState,
  type LiveTtsBundle,
} from './liveWsBridgeEngine.ts';
import { LocalWhisperStt } from './localWhisperStt.ts';
import { getVoiceSettings } from './tinyAsrStt.ts';
import { voiceLockService } from './voiceLockService.ts';

export { processVoiceUtterance, type LiveVoiceReplyHandlerInput } from './liveUtteranceHandler.ts';

let sharedPipeline: LiveVoicePipeline | null = null;
let sharedTtsBundle: LiveTtsBundle | null = null;
const sharedGeminiBridge = new LiveGeminiBridge();
let sharedSttKey = '';
let lastBroadcastErrorKey = '';
let lastBroadcast: ((message: LiveWsServerMessage) => void) | null = null;
let activeManager: LiveSessionManager | null = null;
let lastVoiceLockRejectSpeakAt = 0;
let unsubscribeTaskAlerts: (() => void) | null = null;

function ensurePipeline(manager: LiveSessionManager, broadcast: (message: LiveWsServerMessage) => void): LiveVoicePipeline {
  activeManager = manager;
  lastBroadcast = broadcast;
  const cfg = manager.getSnapshot().config;
  const voiceCfg = getVoiceSettings();
  const nextSttKey = `${cfg.sttBinaryPath ?? ''}|${cfg.sttModelPath ?? ''}|${voiceCfg.ttsEngine}|${voiceCfg.ttsVoice}`;
  if (sharedPipeline && sharedSttKey === nextSttKey) return sharedPipeline;
  if (sharedPipeline) sharedPipeline.stop();
  sharedSttKey = nextSttKey;
  lastBroadcastErrorKey = '';

  sharedTtsBundle = createLiveTtsBundle({
    voice: cfg.ttsVoice || voiceCfg.ttsVoice,
    sendAudio: (payload) => { if (!lastBroadcast) return false; lastBroadcast({ type: 'tts.audio', ...payload }); return true; },
    sendStop: () => { lastBroadcast?.({ type: 'tts.stop' }); },
  });

  sharedPipeline = new LiveVoicePipeline({
    vadConfig: { rmsThreshold: 0.018, hangoverMs: 820, minSpeechMs: 320, preRollMs: 520 },
    postTtsCooldownMs: 220,
    allowVoiceBargeIn: true,
    onInterruptThinking: () => { activeManager?.abortActiveTurn('user_voice_interrupt'); },
    voiceLock: {
      isEnabled: () => voiceLockService.isEnabled(),
      isEnrolling: () => voiceLockService.isEnrolling(),
      getStatus: () => voiceLockService.getStatus(),
      verify: (pcm, threshold) => { const res = voiceLockService.verify(pcm, threshold); lastBroadcast?.({ type: 'voice_lock.status', status: voiceLockService.getStatus() }); return res; },
      maskNonOwnerAudio: (pcm, threshold) => { const res = voiceLockService.maskNonOwnerAudio(pcm, threshold); lastBroadcast?.({ type: 'voice_lock.status', status: voiceLockService.getStatus() }); return res; },
      onEnrolledSegment: (seg) => {
        const res = voiceLockService.addEnrollmentSample(seg.pcm);
        lastBroadcast?.({ type: 'voice_lock.status', status: res.status });
        const msg = res.done ? 'Głos zapisany! Voice Lock aktywny.' : `Powiedz zdanie ${res.progress + 1}/${res.total}…`;
        if (activeManager) lastBroadcast?.({ type: 'transcript', entry: activeManager.addTranscript({ role: 'system', source: 'tool', text: msg, final: true }) });
      },
    },
    stt: new LocalWhisperStt({ binaryPath: cfg.sttBinaryPath, modelPath: cfg.sttModelPath }),
    tts: sharedTtsBundle.speaker, localStt: cfg.localStt, localTts: cfg.localTts, ttsVoice: sharedTtsBundle.activeVoice,
    onLowConfidence: (info) => {
      if (!activeManager) return;
      lastBroadcast?.({ type: 'transcript', entry: activeManager.addTranscript({ role: 'assistant', source: 'voice', text: info.reply, final: true }) });
      lastBroadcast?.({ type: 'status.detail', mode: 'SPEAKING', detail: info.reply });
    },
    onStatus: (status, detail) => {
      if (!activeManager) return;
      activeManager.setVoiceStatus(status);
      lastBroadcast?.({ type: 'session.snapshot', snapshot: enrichSnapshotWithVoiceState(activeManager.getSnapshot(), sharedTtsBundle) });
      if (status === 'listening') lastBroadcast?.({ type: 'status.detail', mode: 'LISTENING', detail: 'Słucham…' });
      else if (status === 'transcribing') lastBroadcast?.({ type: 'status.detail', mode: 'THINKING', detail: 'Rozpoznaję…' });
      else if (status === 'speaking') lastBroadcast?.({ type: 'status.detail', mode: 'SPEAKING', detail: 'Mówię (kliknij lub mów, aby przerwać)' });
      if (detail && (status === 'error' || status === 'missing_binary' || status === 'missing_model')) {
        const errKey = `${status}:${detail}`;
        if (errKey === lastBroadcastErrorKey) return;
        lastBroadcastErrorKey = errKey;
        lastBroadcast?.({ type: 'error', code: status.toUpperCase(), message: detail });
      }
    },
    onMetrics: (m) => { activeManager?.updateVoiceMetrics({ lastModelProcessingMs: m.lastModelProcessingMs, lastTotalWaitMs: m.lastTotalWaitMs, lastTtsLatencyMs: m.lastTtsLatencyMs, droppedSilenceSegments: m.droppedSilenceSegments }); },
    onUtterance: async (text, _stt, _seg, signal) => (!activeManager || !lastBroadcast)
      ? undefined
      : processVoiceUtterance({ text, signal, manager: activeManager, broadcast: lastBroadcast, pipeline: sharedPipeline, ttsBundle: sharedTtsBundle }),
    onVoiceLockRejected: (info) => {
      if (Date.now() - lastVoiceLockRejectSpeakAt < 8000) return;
      lastVoiceLockRejectSpeakAt = Date.now();
      if (activeManager) lastBroadcast?.({ type: 'transcript', entry: activeManager.addTranscript({ role: 'system', source: 'voice', text: `Odrzucono obcy głos (score: ${info.score.toFixed(2)}).`, final: true }) });
      void sharedPipeline?.speak('Nie rozpoznaję tego głosu. Słucham tylko właściciela.');
    },
  });

  if (!unsubscribeTaskAlerts) {
    unsubscribeTaskAlerts = subscribeTaskEvents((evt) => {
      const handoffId = activeManager?.getSnapshot().activeHandoffTaskId;
      if (!handoffId || evt.taskId !== handoffId) return;
      const detailText = typeof (evt as { payload?: { summary?: unknown } }).payload?.summary === 'string'
        ? String((evt as { payload?: { summary?: string } }).payload?.summary)
        : undefined;
      if (evt.type === 'task.completed') void sharedPipeline?.speak(buildNaturalTaskAlert('completed', detailText));
      else if (evt.type === 'task.failed') void sharedPipeline?.speak(buildNaturalTaskAlert('failed', detailText));
      else if (evt.type === 'computer.approval_needed' || evt.type === 'browser.auth_required') {
        void sharedPipeline?.speak(buildNaturalTaskAlert('approval'));
      }
    });
  }
  return sharedPipeline;
}

export async function handleLiveWsMessage(params: {
  msg: LiveWsClientMessage; ws: WebSocket; manager: LiveSessionManager; broadcast: (message: LiveWsServerMessage) => void;
}): Promise<void> {
  const { msg, ws, manager, broadcast } = params;
  const reply = (payload: LiveWsServerMessage) => { if (ws.readyState === 1) ws.send(JSON.stringify(payload)); };

  switch (msg.type) {
    case 'session.start': {
      const prevSnap = manager.getSnapshot();
      const wasActive = prevSnap.state === 'ACTIVE';
      const hadSttError = prevSnap.voiceStatus === 'missing_binary' || prevSnap.voiceStatus === 'missing_model' || prevSnap.voiceStatus === 'error';
      const snapshot = msg.retry ? manager.retry(msg.config) : manager.startOrRestore(msg.config);
      if (snapshot.state === 'ACTIVE' && !killSwitch.isStopped() && snapshot.config.autoGrantDesktopConsent !== false) manager.setDesktopConsent(true);
      const vlStatus = voiceLockService.getStatus();
      if (vlStatus.enrolled && msg.config?.voiceLockEnabled === undefined && !vlStatus.enabled) voiceLockService.setEnabled(true);
      reply({ type: 'voice_lock.status', status: voiceLockService.getStatus() });
      const pipeline = ensurePipeline(manager, broadcast);
      pipeline.resetTtsState();
      if (!wasActive || msg.retry || hadSttError) { lastBroadcastErrorKey = ''; pipeline.resetSttError(); }
      pipeline.updateConfig({ localStt: snapshot.config.localStt, localTts: snapshot.config.localTts, ttsVoice: snapshot.config.ttsVoice });
      reply({ type: 'session.snapshot', snapshot: enrichSnapshotWithVoiceState(snapshot, sharedTtsBundle) });
      if (isGeminiLiveMode(snapshot.config.conversationMode) && snapshot.state === 'ACTIVE') {
        void sharedGeminiBridge.ensureConnected(manager, broadcast);
      } else if (!wasActive && snapshot.state === 'ACTIVE' && snapshot.config.localTts) {
        void pipeline.speak(GREETING_TEXT);
      }
      return;
    }
    case 'session.stop':
      sharedPipeline?.cancelPending('session_stop');
      void sharedGeminiBridge.disconnect('session_stop');
      if (unsubscribeTaskAlerts) { unsubscribeTaskAlerts(); unsubscribeTaskAlerts = null; }
      resetLiveContextState();
      reply({ type: 'session.snapshot', snapshot: manager.stop(msg.reason) });
      broadcast({ type: 'overlay.clear' });
      return;
    case 'session.config': {
      const snapshot = manager.updateConfig(msg.patch);
      if (typeof msg.patch.voiceLockEnabled === 'boolean') voiceLockService.setEnabled(msg.patch.voiceLockEnabled);
      if (typeof msg.patch.voiceLockThreshold === 'number') voiceLockService.setThreshold(msg.patch.voiceLockThreshold);
      sharedPipeline?.updateConfig({ localStt: snapshot.config.localStt, localTts: snapshot.config.localTts, ttsVoice: snapshot.config.ttsVoice });
      if (isGeminiLiveMode(snapshot.config.conversationMode)) {
        sharedPipeline?.cancelPending('switched_to_gemini_live');
        void sharedGeminiBridge.ensureConnected(manager, broadcast);
      } else {
        void sharedGeminiBridge.disconnect('switched_to_local');
        broadcast({ type: 'status.detail', mode: 'LISTENING', detail: 'Słucham…' });
      }
      reply({ type: 'session.snapshot', snapshot: enrichSnapshotWithVoiceState(snapshot, sharedTtsBundle) });
      reply({ type: 'voice_lock.status', status: voiceLockService.getStatus() });
      return;
    }
    case 'voice_lock.enroll_start': {
      const status = voiceLockService.startEnrollment();
      broadcast({ type: 'voice_lock.status', status });
      broadcast({ type: 'transcript', entry: manager.addTranscript({ role: 'system', source: 'tool', text: `Powiedz zdanie 1/${status.total}…`, final: true }) });
      return;
    }
    case 'voice_lock.enroll_cancel':
      broadcast({ type: 'voice_lock.status', status: voiceLockService.cancelEnrollment() });
      return;
    case 'voice_lock.clear':
      broadcast({ type: 'voice_lock.status', status: voiceLockService.clearVoiceprint() });
      return;
    case 'input.audio_pcm': {
      const snap = manager.getSnapshot();
      if (snap.state !== 'ACTIVE') return;
      if (isGeminiLiveMode(snap.config.conversationMode)) {
        const connected = await sharedGeminiBridge.ensureConnected(manager, broadcast);
        if (connected) await sharedGeminiBridge.sendAudioPcm(msg.dataBase64, msg.sampleRate ?? 16_000);
        return;
      }
      ensurePipeline(manager, broadcast).pushPcm(Buffer.from(msg.dataBase64, 'base64'));
      return;
    }
    case 'input.audio_flush':
      if (!isGeminiLiveMode(manager.getSnapshot().config.conversationMode) && sharedPipeline) await sharedPipeline.flush();
      return;
    case 'tts.ended':
      sharedTtsBundle?.speaker.notifyPlaybackEnded?.(msg.playbackId);
      return;
    case 'consent.set': {
      const res = manager.setDesktopConsent(msg.granted);
      reply({ type: 'session.snapshot', snapshot: res.snapshot });
      if (!res.ok && res.reason) reply({ type: 'error', code: 'CONSENT_DENIED', message: res.reason });
      return;
    }
    case 'input.text': {
      const clean = msg.text.trim();
      if (!clean) return;
      if (manager.getSnapshot().state !== 'ACTIVE') manager.startOrRestore();
      if (isGeminiLiveMode(manager.getSnapshot().config.conversationMode)) {
        const ok = await sharedGeminiBridge.ensureConnected(manager, broadcast);
        if (ok) await sharedGeminiBridge.sendText(clean);
        return;
      }
      const pipeline = ensurePipeline(manager, broadcast);
      void processVoiceUtterance({ text: clean, source: 'text', manager, broadcast, pipeline, ttsBundle: sharedTtsBundle }).then((spoken) => {
        if (spoken && manager.getSnapshot().config.localTts) void pipeline.speak(spoken);
      });
      return;
    }
    case 'barge_in':
      sharedPipeline?.cancelPending(msg.reason ?? 'user_barge_in');
      sharedGeminiBridge.interrupt(broadcast);
      reply({ type: 'session.snapshot', snapshot: manager.bargeIn(msg.reason) });
      return;
    case 'vision.privacy':
      reply({ type: 'session.snapshot', snapshot: manager.updateConfig({ visionPrivacyPaused: msg.paused }) });
      return;
    case 'handoff.to_orchestrator': {
      try {
        const res = handoffLiveToOrchestrator({ prompt: msg.prompt, agentId: msg.agentId, sessionManager: manager });
        broadcast({ type: 'handoff.created', taskId: res.task.id, prompt: msg.prompt, releasedDesktop: res.releasedDesktop });
      } catch (err) { reply({ type: 'error', code: 'HANDOFF_FAILED', message: err instanceof Error ? err.message : 'Handoff failed.' }); }
      return;
    }
    case 'overlay.annotate':
      manager.addAnnotation(msg.annotation);
      broadcast({ type: 'overlay.annotation', annotation: msg.annotation });
      return;
    case 'overlay.clear':
      manager.clearAnnotations();
      broadcast({ type: 'overlay.clear' });
      return;
    case 'reclaim_control':
      sharedPipeline?.cancelPending('reclaim_control');
      void sharedGeminiBridge.disconnect('reclaim_control');
      computerUseService.reclaimDesktopControl(msg.reason ?? 'NEXUS LIVE reclaim control');
      manager.revokeDesktopConsent();
      broadcast({ type: 'overlay.clear' });
      reply({ type: 'session.snapshot', snapshot: manager.getSnapshot() });
      return;
    case 'emergency_stop':
      sharedPipeline?.cancelPending('emergency_stop');
      void sharedGeminiBridge.disconnect('emergency_stop');
      computerUseService.triggerEmergencyStop(msg.reason ?? 'NEXUS LIVE Emergency Stop');
      broadcast({ type: 'overlay.clear' });
      reply({ type: 'session.snapshot', snapshot: manager.getSnapshot() });
      return;
  }
}

export function handleLiveWsClientDisconnected(remainingClients: number): void {
  if (remainingClients === 0) {
    sharedPipeline?.cancelPending('ws_disconnected');
    sharedPipeline?.resetTtsState();
    sharedTtsBundle?.speaker.interrupt();
    void sharedGeminiBridge.disconnect('ws_disconnected');
  }
}
