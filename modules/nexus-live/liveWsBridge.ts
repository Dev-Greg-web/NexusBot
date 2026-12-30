import type WebSocket from 'ws';
import { computerUseService } from '../computer-use/computerUseService.ts';
import { subscribeTaskEvents } from '../../shared/event-hub/eventHub.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { evaluateLiveModelAccess } from './liveCostPolicy.ts';
import { runGroqLiveTurn } from './groqLiveBrain.ts';
import { routeLiveBrainTurn } from './liveBrainRouter.ts';
import { buildLiveContextBlock, redactCredentialsForTranscript, resetLiveContextState, updateLiveContextFromTool } from './liveContextState.ts';
import { tryExecuteFastLiveIntent } from './liveFastIntent.ts';
import { executeLiveInstantAction, extractLiveAction } from './liveInstantActions.ts';
import { handoffLiveToOrchestrator } from './liveOrchestratorHandoff.ts';
import {
  extractLiveHandoff, GREETING_TEXT, OPENROUTER_FALLBACK_ADDON,
  stripHiddenLiveTags, truncateForTts, VOICE_SYSTEM_PROMPT,
} from './livePromptAndHelpers.ts';
import { SentenceTtsStreamer } from './liveSentenceTts.ts';
import type { LiveSessionManager } from './liveSessionManager.ts';
import { defaultLiveAgent } from './liveToolBridge.ts';
import type { LiveWsClientMessage, LiveWsServerMessage } from './liveTypes.ts';
import { LiveVoicePipeline } from './liveVoicePipeline.ts';
import { LocalPiperTts } from './localPiperTts.ts';
import { LocalWhisperStt } from './localWhisperStt.ts';
import { voiceLockService } from './voiceLockService.ts';

let sharedPipeline: LiveVoicePipeline | null = null;
let sharedTts: LocalPiperTts | null = null;
let sharedSttKey = '';
let lastBroadcastErrorKey = '';
let lastBroadcast: ((message: LiveWsServerMessage) => void) | null = null;
let activeManager: LiveSessionManager | null = null;
let lastVoiceLockRejectSpeakAt = 0;
let unsubscribeTaskAlerts: (() => void) | null = null;

export interface LiveVoiceReplyHandlerInput {
  text: string;
  source?: 'voice' | 'text';
  manager: LiveSessionManager;
  broadcast: (message: LiveWsServerMessage) => void;
  routeTurn?: typeof routeLiveBrainTurn;
}

export async function processVoiceUtterance(input: LiveVoiceReplyHandlerInput): Promise<string | undefined> {
  const { text, manager, broadcast, routeTurn = routeLiveBrainTurn, source = 'voice' } = input;
  if (manager.getSnapshot().state !== 'ACTIVE') return undefined;
  const safeDisplayText = redactCredentialsForTranscript(text);
  const userEntry = manager.addTranscript({ role: 'user', source, text: safeDisplayText, final: true });
  broadcast({ type: 'transcript', entry: userEntry });

  const fast = await tryExecuteFastLiveIntent(text);
  if (fast) {
    updateLiveContextFromTool(fast.toolName, fast.args, { ok: fast.ok });
    broadcast({ type: 'transcript', entry: manager.addTranscript({ role: 'system', source: 'tool', text: fast.summary, final: true }) });
    const aEntry = manager.addTranscript({ role: 'assistant', source, text: fast.spoken, final: true, provider: 'openrouter', modelId: 'fast-intent' });
    broadcast({ type: 'transcript', entry: aEntry });
    broadcast({ type: 'assistant.done', provider: 'openrouter', modelId: 'fast-intent', estimatedSpendUsd: manager.getSnapshot().estimatedSpendUsd });
    return truncateForTts(fast.spoken);
  }

  const turn = manager.beginTurn();
  const turnId = userEntry.id;
  const startedAt = Date.now();
  let chunks = 0;
  let rawStream = '';
  console.info('[nexus-live] voice_utterance_created', JSON.stringify({ turnId, chars: safeDisplayText.length, source }));

  const snap = manager.getSnapshot();
  const liveAgent = defaultLiveAgent();
  const history = manager.getTranscript(6).map((entry) => ({
    role: entry.role === 'assistant' ? 'assistant' as const : 'user' as const,
    content: entry.text.replace(/\nWidoczne elementy:[\s\S]*$/i, '').trim(),
  }));
  if (history.length > 0 && history[history.length - 1].role === 'user' && safeDisplayText !== text) {
    history[history.length - 1] = { role: 'user', content: text };
  }
  const ctxBlock = buildLiveContextBlock();
  const systemContent = ctxBlock ? `${VOICE_SYSTEM_PROMPT}\n${ctxBlock}` : VOICE_SYSTEM_PROMPT;
  const messages = [{ role: 'system' as const, content: systemContent }, ...history];
  console.info('[nexus-live] live_request_built', JSON.stringify({
    turnId, messagesCount: messages.length, chars: messages.reduce((sum, m) => sum + m.content.length, 0),
  }));

  try {
    let result: Awaited<ReturnType<typeof routeLiveBrainTurn>> | null = null;
    let usedGroq = false;
    const streamer = snap.config.localTts && sharedPipeline
      ? new SentenceTtsStreamer((sentence) => sharedPipeline!.speak(sentence))
      : null;
    if (streamer) {
      turn.signal.addEventListener('abort', () => streamer.cancel(), { once: true });
    }
    let lastCleanTtsLen = 0;
    const pushCleanToStreamer = (raw: string) => {
      if (!streamer) return;
      if (/<live_(?:action|handoff)/i.test(raw)) return;
      const clean = stripHiddenLiveTags(raw);
      if (clean.length > lastCleanTtsLen) {
        streamer.push(clean.slice(lastCleanTtsLen));
        lastCleanTtsLen = clean.length;
      }
    };
    const groqAccess = evaluateLiveModelAccess({
      config: snap.config,
      modelId: 'openai/gpt-oss-120b',
      provider: 'groq',
      pricingInput: null,
      pricingOutput: null,
      isFree: false,
      currentSessionSpendUsd: snap.estimatedSpendUsd,
    });
    if (!input.routeTurn && groqAccess.allowed) {
      const groqRes = await runGroqLiveTurn({
        messages, temperature: liveAgent.aiConfig.params.temperature, maxTokens: 1024,
        signal: turn.signal, sessionManager: manager,
        onDelta: (delta) => {
          chunks++;
          rawStream += delta;
          const clean = stripHiddenLiveTags(rawStream);
          broadcast({ type: 'assistant.delta', text: clean, replace: true });
          pushCleanToStreamer(rawStream);
        },
        onToolExecuted: (info) => {
          const uiText = info.name === 'browser_read_page'
            ? 'Przeanalizowano stronę'
            : info.summary.replace(/\nWidoczne elementy:[\s\S]*$/i, '').trim();
          const toolEntry = manager.addTranscript({ role: 'system', source: 'tool', text: uiText, final: true });
          broadcast({ type: 'transcript', entry: toolEntry });
        },
      });
      if (groqRes.ok) {
        usedGroq = true;
        manager.recordModelUsage({
          provider: 'openrouter',
          model: `groq/${groqRes.modelId}`,
          usage: groqRes.usage,
          processingMs: Date.now() - startedAt,
        });
        result = {
          ok: true, provider: 'openrouter', modelId: `groq/${groqRes.modelId}`,
          text: groqRes.text, estimatedSpendUsd: manager.getSnapshot().estimatedSpendUsd,
        };
      }
    }

    if (!result && !turn.signal.aborted) {
      const fallbackMessages = [
        { role: 'system' as const, content: `${VOICE_SYSTEM_PROMPT}\n\n${OPENROUTER_FALLBACK_ADDON}` },
        ...history,
      ];
      result = await routeTurn({
        request: {
          botId: snap.config.agentId?.trim() || liveAgent.id,
          botName: liveAgent.name,
          mode: 'free_pool', primary: null, fallbacks: [], freePoolIds: [],
          useOpenRouterFreeAuto: true, ttftTimeoutMs: 6000,
          params: { ...liveAgent.aiConfig.params, maxTokens: 1024 },
          messages: fallbackMessages,
        },
        config: snap.config,
        sessionManager: manager,
        signal: turn.signal,
        emit: (event) => {
          if (event.type === 'delta' && event.text) {
            chunks++;
            rawStream = event.replace ? event.text : rawStream + event.text;
            broadcast({ type: 'assistant.delta', text: stripHiddenLiveTags(rawStream), replace: true });
          }
        },
      });
    }

    if (turn.signal.aborted || !result) return undefined;
    if (!result.ok || !result.text.trim()) {
      const msg = result.error ?? 'Nie udało się wygenerować odpowiedzi głosowej.';
      manager.setState(manager.getSnapshot().state, msg);
      broadcast({ type: 'error', code: 'BRAIN_ERROR', message: msg });
      broadcast({ type: 'session.snapshot', snapshot: manager.getSnapshot() });
      return undefined;
    }

    if (turn.signal.aborted || manager.getSnapshot().state !== 'ACTIVE') return undefined;
    let replyText = result.text.trim();
    if (!usedGroq) {
      const { cleanedText: afterActionText, action: instantAction } = extractLiveAction(result.text);
      const { spokenText, handoffPrompt } = extractLiveHandoff(afterActionText);
      replyText = spokenText;
      if (instantAction) {
        const actionRes = executeLiveInstantAction(instantAction);
        console.info('[nexus-live] instant_action_executed', JSON.stringify({ action: instantAction.action, ok: actionRes.ok, path: actionRes.path }));
        const toolEntry = manager.addTranscript({ role: 'system', source: 'tool', text: actionRes.summary, final: true });
        broadcast({ type: 'transcript', entry: toolEntry });
        replyText = actionRes.ok ? (replyText || actionRes.summary) : actionRes.summary;
        if (!actionRes.ok && actionRes.fallbackToHandoff && !killSwitch.isStopped() && instantAction.action === 'click_text') {
          try {
            const res = handoffLiveToOrchestrator({ prompt: `Kliknij element o nazwie: ${instantAction.text}`, sessionManager: manager });
            broadcast({ type: 'handoff.created', taskId: res.task.id, prompt: instantAction.text, releasedDesktop: res.releasedDesktop });
          } catch { /* ignore */ }
        }
      } else if (handoffPrompt) {
        if (killSwitch.isStopped()) {
          replyText = 'Emergency Stop aktywny — zablokowano akcję na komputerze.';
        } else {
          try {
            const res = handoffLiveToOrchestrator({ prompt: handoffPrompt, sessionManager: manager });
            broadcast({ type: 'handoff.created', taskId: res.task.id, prompt: handoffPrompt, releasedDesktop: res.releasedDesktop });
            if (!replyText) replyText = 'Przekazałem to zadanie do wykonania.';
          } catch (err) {
            broadcast({ type: 'error', code: 'HANDOFF_FAILED', message: err instanceof Error ? err.message : 'Błąd handoff.' });
            replyText = 'Nie udało się przekazać tego zadania.';
          }
        }
      }
    }

    console.info('[nexus-live] assistant_response_finalized', JSON.stringify({
      turnId, chars: replyText.length, chunks, modelId: result.modelId ?? 'unknown', durationMs: Date.now() - startedAt, status: 'ok',
    }));
    const assistantEntry = manager.addTranscript({
      role: 'assistant', source, text: replyText, final: true, provider: result.provider, modelId: result.modelId,
    });
    broadcast({ type: 'transcript', entry: assistantEntry });
    broadcast({ type: 'assistant.done', provider: result.provider ?? 'unknown', modelId: result.modelId ?? 'unknown', estimatedSpendUsd: result.estimatedSpendUsd });
    broadcast({ type: 'session.snapshot', snapshot: manager.getSnapshot() });
    if (streamer?.didSpeak()) {
      await streamer.finish();
      return undefined;
    }
    return truncateForTts(replyText);
  } catch (err) {
    if (turn.signal.aborted) return undefined;
    const msg = err instanceof Error ? err.message : String(err);
    manager.setState(manager.getSnapshot().state, msg);
    broadcast({ type: 'error', code: 'BRAIN_ERROR', message: msg });
    broadcast({ type: 'session.snapshot', snapshot: manager.getSnapshot() });
    return undefined;
  } finally {
    turn.done();
  }
}

function ensurePipeline(manager: LiveSessionManager, broadcast: (message: LiveWsServerMessage) => void): LiveVoicePipeline {
  activeManager = manager;
  lastBroadcast = broadcast;
  const cfg = manager.getSnapshot().config;
  const nextSttKey = `${cfg.sttBinaryPath ?? ''}|${cfg.sttModelPath ?? ''}`;
  if (sharedPipeline && sharedSttKey === nextSttKey) return sharedPipeline;
  if (sharedPipeline) sharedPipeline.stop();
  sharedSttKey = nextSttKey;
  lastBroadcastErrorKey = '';

  sharedTts = new LocalPiperTts({
    voice: cfg.ttsVoice,
    sendAudio: (payload) => { if (!lastBroadcast) return false; lastBroadcast({ type: 'tts.audio', ...payload }); return true; },
    sendStop: () => { lastBroadcast?.({ type: 'tts.stop' }); },
  });

  sharedPipeline = new LiveVoicePipeline({
    vadConfig: { rmsThreshold: 0.075, hangoverMs: 750, minSpeechMs: 320, preRollMs: 384 },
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
        if (activeManager) { lastBroadcast?.({ type: 'transcript', entry: activeManager.addTranscript({ role: 'system', source: 'tool', text: msg, final: true }) }); }
      },
    },
    stt: new LocalWhisperStt({ binaryPath: cfg.sttBinaryPath, modelPath: cfg.sttModelPath }),
    tts: sharedTts, localStt: cfg.localStt, localTts: cfg.localTts, ttsVoice: cfg.ttsVoice,
    onStatus: (status, detail) => {
      if (!activeManager) return;
      activeManager.setVoiceStatus(status);
      lastBroadcast?.({ type: 'session.snapshot', snapshot: activeManager.getSnapshot() });
      if (detail && (status === 'error' || status === 'missing_binary' || status === 'missing_model')) {
        const errKey = `${status}:${detail}`;
        if (errKey === lastBroadcastErrorKey) return;
        lastBroadcastErrorKey = errKey;
        lastBroadcast?.({ type: 'error', code: status.toUpperCase(), message: detail });
      }
    },
    onMetrics: (m) => { activeManager?.updateVoiceMetrics({ lastModelProcessingMs: m.lastModelProcessingMs, lastTotalWaitMs: m.lastTotalWaitMs, lastTtsLatencyMs: m.lastTtsLatencyMs, droppedSilenceSegments: m.droppedSilenceSegments }); },
    onUtterance: async (text) => (!activeManager || !lastBroadcast) ? undefined : processVoiceUtterance({ text, manager: activeManager, broadcast: lastBroadcast }),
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
      if (evt.type === 'task.completed') void sharedPipeline?.speak('Zadanie w tle zostało ukończone.');
      else if (evt.type === 'task.failed') void sharedPipeline?.speak('Zadanie w tle zakończyło się błędem.');
      else if (evt.type === 'computer.approval_needed' || evt.type === 'browser.auth_required') {
        void sharedPipeline?.speak('Zadanie w tle wymaga Twojego potwierdzenia.');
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
      const vlAfter = voiceLockService.getStatus();
      console.info('[nexus-live] voice_lock_init', JSON.stringify({ enabled: vlAfter.enabled, enrolled: vlAfter.enrolled, modelReady: vlAfter.modelReady, threshold: vlAfter.threshold }));
      reply({ type: 'voice_lock.status', status: vlAfter });
      const pipeline = ensurePipeline(manager, broadcast);
      pipeline.resetTtsState();
      if (!wasActive || msg.retry || hadSttError) { lastBroadcastErrorKey = ''; pipeline.resetSttError(); }
      pipeline.updateConfig({ localStt: snapshot.config.localStt, localTts: snapshot.config.localTts, ttsVoice: snapshot.config.ttsVoice });
      reply({ type: 'session.snapshot', snapshot });
      if (!wasActive && snapshot.state === 'ACTIVE' && snapshot.config.localTts) void pipeline.speak(GREETING_TEXT);
      return;
    }
    case 'session.stop':
      sharedPipeline?.cancelPending('session_stop');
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
      reply({ type: 'session.snapshot', snapshot });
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
    case 'input.audio_pcm':
      if (manager.getSnapshot().state !== 'ACTIVE') return;
      ensurePipeline(manager, broadcast).pushPcm(Buffer.from(msg.dataBase64, 'base64'));
      return;
    case 'input.audio_flush':
      if (sharedPipeline) await sharedPipeline.flush();
      return;
    case 'tts.ended':
      sharedTts?.notifyPlaybackEnded(msg.playbackId);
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
      const pipeline = ensurePipeline(manager, broadcast);
      void processVoiceUtterance({ text: clean, source: 'text', manager, broadcast }).then((spoken) => {
        if (spoken && manager.getSnapshot().config.localTts) void pipeline.speak(spoken);
      });
      return;
    }
    case 'barge_in':
      sharedPipeline?.cancelPending(msg.reason ?? 'user_barge_in');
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
      computerUseService.reclaimDesktopControl(msg.reason ?? 'NEXUS LIVE reclaim control');
      manager.revokeDesktopConsent();
      broadcast({ type: 'overlay.clear' });
      reply({ type: 'session.snapshot', snapshot: manager.getSnapshot() });
      return;
    case 'emergency_stop':
      sharedPipeline?.cancelPending('emergency_stop');
      computerUseService.triggerEmergencyStop(msg.reason ?? 'NEXUS LIVE Emergency Stop');
      broadcast({ type: 'overlay.clear' });
      reply({ type: 'session.snapshot', snapshot: manager.getSnapshot() });
      return;
  }
}

export function handleLiveWsClientDisconnected(remainingClients: number): void {
  if (remainingClients === 0) {
    sharedPipeline?.cancelPending('ws_disconnected');
    sharedTts?.interrupt();
  }
}
