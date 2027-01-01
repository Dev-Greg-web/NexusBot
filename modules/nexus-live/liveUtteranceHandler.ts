import { killSwitch } from '../../shared/security/killSwitch.ts';
import { routeLiveBrainTurn } from './liveBrainRouter.ts';
import { runLiveToolBrain } from './liveToolBrain.ts';
import { buildLiveContextBlock, redactCredentialsForTranscript, updateLiveContextFromTool } from './liveContextState.ts';
import { evaluateLiveModelAccess } from './liveCostPolicy.ts';
import { tryExecuteFastLiveIntent } from './liveFastIntent.ts';
import { executeLiveInstantAction, extractLiveAction } from './liveInstantActions.ts';
import { handoffLiveToOrchestrator } from './liveOrchestratorHandoff.ts';
import {
  extractLiveHandoff, OPENROUTER_FALLBACK_ADDON,
  stripHiddenLiveTags, truncateForTts, VOICE_SYSTEM_PROMPT,
} from './livePromptAndHelpers.ts';
import { SentenceTtsStreamer } from './liveSentenceTts.ts';
import type { LiveSessionManager } from './liveSessionManager.ts';
import { defaultLiveAgent } from './liveToolBridge.ts';
import type { LiveWsServerMessage } from './liveTypes.ts';
import type { LiveVoicePipeline } from './liveVoicePipeline.ts';
import { enrichSnapshotWithVoiceState, isDuplicateSummary, type LiveTtsBundle } from './liveWsBridgeEngine.ts';
import { formatNaturalHandoffSpoken, sanitizeSpeechText } from './speechTextSanitizer.ts';

export interface LiveVoiceReplyHandlerInput {
  text: string;
  source?: 'voice' | 'text';
  signal?: AbortSignal;
  manager: LiveSessionManager;
  broadcast: (message: LiveWsServerMessage) => void;
  pipeline?: LiveVoicePipeline | null;
  ttsBundle?: LiveTtsBundle | null;
  routeTurn?: typeof routeLiveBrainTurn;
}

export async function processVoiceUtterance(input: LiveVoiceReplyHandlerInput): Promise<string | undefined> {
  const { text, manager, broadcast, pipeline = null, ttsBundle = null, routeTurn = routeLiveBrainTurn, source = 'voice' } = input;
  if (manager.getSnapshot().state !== 'ACTIVE' || input.signal?.aborted) return undefined;
  const safeDisplayText = redactCredentialsForTranscript(text);
  const userEntry = manager.addTranscript({ role: 'user', source, text: safeDisplayText, final: true });
  broadcast({ type: 'transcript', entry: userEntry });

  const fast = await tryExecuteFastLiveIntent(text);
  if (input.signal?.aborted) return undefined;
  let offlineErrorContext: string | undefined;
  if (fast && (!fast.ok && fast.retriableByAi)) {
    const reason = fast.spoken.replace(/^Błąd:\s*/i, '').trim();
    offlineErrorContext = `[Próba offline: ${fast.attemptedAction ?? fast.toolName} → Błąd: ${reason}]`;
  } else if (fast) {
    updateLiveContextFromTool(fast.toolName, fast.args, { ok: fast.ok });
    const cleanSpoken = sanitizeSpeechText(fast.spoken) || fast.spoken;
    broadcast({ type: 'status.detail', mode: 'EXECUTING', detail: `Wykonuję: ${cleanSpoken}` });
    if (!isDuplicateSummary(fast.summary, cleanSpoken)) {
      broadcast({ type: 'transcript', entry: manager.addTranscript({ role: 'system', source: 'tool', text: sanitizeSpeechText(fast.summary) || fast.summary, final: true }) });
    }
    const aEntry = manager.addTranscript({ role: 'assistant', source, text: cleanSpoken, final: true, provider: 'openrouter', modelId: 'fast-intent' });
    broadcast({ type: 'transcript', entry: aEntry });
    broadcast({ type: 'assistant.done', provider: 'openrouter', modelId: 'fast-intent', estimatedSpendUsd: manager.getSnapshot().estimatedSpendUsd });
    return truncateForTts(cleanSpoken);
  }

  const turn = manager.beginTurn();
  const onExternalAbort = () => manager.abortActiveTurn('pipeline_preempted');
  input.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const turnId = userEntry.id;
  const startedAt = Date.now();
  let chunks = 0;
  let rawStream = '';

  const snap = manager.getSnapshot();
  const liveAgent = defaultLiveAgent();
  const history = manager.getTranscript(6).map((entry) => ({
    role: entry.role === 'assistant' ? 'assistant' as const : 'user' as const,
    content: entry.text.replace(/\nWidoczne elementy:[\s\S]*$/i, '').trim(),
  }));
  const ctxBlock = buildLiveContextBlock();
  const messages = [{ role: 'system' as const, content: ctxBlock ? `${VOICE_SYSTEM_PROMPT}\n${ctxBlock}` : VOICE_SYSTEM_PROMPT }, ...history];
  console.info('[nexus-live] voice_utterance_created', JSON.stringify({ turnId, chars: safeDisplayText.length, source }));
  console.info('[nexus-live] live_request_built', JSON.stringify({
    turnId, messagesCount: messages.length, chars: messages.reduce((sum, m) => sum + m.content.length, 0),
  }));
  broadcast({ type: 'status.detail', mode: 'THINKING', detail: 'Myślę…' });

  try {
    let result: Awaited<ReturnType<typeof routeLiveBrainTurn>> | null = null;
    let usedGroq = false;
    const streamer = snap.config.localTts && pipeline
      ? new SentenceTtsStreamer((sentence) => pipeline.speak(sentence))
      : null;
    if (streamer) {
      turn.signal.addEventListener('abort', () => streamer.cancel(), { once: true });
    }
    let lastCleanTtsLen = 0;
    const pushCleanToStreamer = (raw: string) => {
      if (!streamer || /<live_(?:action|handoff)/i.test(raw)) return;
      const clean = stripHiddenLiveTags(raw);
      if (clean.length > lastCleanTtsLen) {
        streamer.push(clean.slice(lastCleanTtsLen));
        lastCleanTtsLen = clean.length;
      }
    };
    const toolAccess = evaluateLiveModelAccess({
      config: snap.config, modelId: 'gemini-helium', provider: 'gemini',
      pricingInput: 0, pricingOutput: 0, isFree: true, currentSessionSpendUsd: snap.estimatedSpendUsd,
    });
    if (!input.routeTurn && toolAccess.allowed) {
      const toolRes = await runLiveToolBrain({
        messages, temperature: liveAgent.aiConfig.params.temperature, maxTokens: 1024,
        signal: turn.signal, sessionManager: manager, offlineErrorContext,
        onDelta: (delta) => {
          chunks++; rawStream += delta;
          broadcast({ type: 'assistant.delta', text: stripHiddenLiveTags(rawStream), replace: true });
          pushCleanToStreamer(rawStream);
        },
        onToolStart: () => {
          pipeline?.extendThinkingWatchdog(25_000);
        },
        onToolExecuted: (info) => {
          const uiText = info.name === 'browser_read_page' ? 'Przeanalizowano stronę' : info.summary.replace(/\nWidoczne elementy:[\s\S]*$/i, '').trim();
          broadcast({ type: 'status.detail', mode: 'EXECUTING', detail: `Wykonuję: ${uiText.slice(0, 60)}` });
          broadcast({ type: 'transcript', entry: manager.addTranscript({ role: 'system', source: 'tool', text: uiText, final: true }) });
        },
      });
      if (toolRes.ok) {
        usedGroq = true;
        const fullModel = `${toolRes.provider}/${toolRes.modelId}`;
        manager.recordModelUsage({ provider: toolRes.provider, model: fullModel, usage: toolRes.usage, processingMs: Date.now() - startedAt });
        result = { ok: true, provider: toolRes.provider, modelId: fullModel, text: toolRes.text, estimatedSpendUsd: manager.getSnapshot().estimatedSpendUsd };
      }
    }

    if (!result && !turn.signal.aborted) {
      const fallbackMessages = [{ role: 'system' as const, content: `${VOICE_SYSTEM_PROMPT}\n\n${OPENROUTER_FALLBACK_ADDON}` }, ...history];
      result = await routeTurn({
        request: {
          botId: snap.config.agentId?.trim() || liveAgent.id, botName: liveAgent.name,
          mode: 'free_pool', primary: null, fallbacks: [], freePoolIds: [],
          useOpenRouterFreeAuto: true, ttftTimeoutMs: 6000,
          params: { ...liveAgent.aiConfig.params, maxTokens: 1024 }, messages: fallbackMessages,
        },
        config: snap.config, sessionManager: manager, signal: turn.signal,
        emit: (event) => {
          if (event.type === 'delta' && event.text) {
            chunks++; rawStream = event.replace ? event.text : rawStream + event.text;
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
        const cleanSummary = sanitizeSpeechText(actionRes.summary) || actionRes.summary;
        replyText = actionRes.ok ? (replyText || cleanSummary) : cleanSummary;
        if (!isDuplicateSummary(actionRes.summary, replyText)) {
          broadcast({ type: 'transcript', entry: manager.addTranscript({ role: 'system', source: 'tool', text: cleanSummary, final: true }) });
        }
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
            if (!replyText) replyText = formatNaturalHandoffSpoken(handoffPrompt);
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
    broadcast({ type: 'session.snapshot', snapshot: enrichSnapshotWithVoiceState(manager.getSnapshot(), ttsBundle) });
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
    input.signal?.removeEventListener('abort', onExternalAbort);
    turn.done();
  }
}
