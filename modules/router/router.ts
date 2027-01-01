import { hasIncompleteComputerToolTag } from '../computer-use/computerUseToolCalls.ts';
import { operationLifecycle } from '../computer-use/operationLifecycle.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import {
  mergeContinuationText, resolveCompletionState,
  type NormalizedFinishReason, type ProviderFailureKind, type StreamCompletionState, type StreamResult, type UsageMetadata,
} from '../../shared/providers/completion.ts';
import {
  buildProviderRecoveryPrompt, classifyProviderError, classifyStreamOutcome, logNativeFunctionDiagnostic,
  logProviderRecoveryEvent, MAX_SHARED_RECOVERY_ATTEMPTS, recoverPartialFunctionCall,
} from '../../shared/providers/providerRecovery.ts';
import {
  ProviderCallError, streamAntigravity, streamGemini, streamOpenRouter,
  type ChatMessage, type StreamParams, type StreamTrace,
} from '../../shared/providers/streamers.ts';
import { streamGroq } from '../../shared/providers/groq.ts';
import { streamOllama } from '../../shared/providers/ollama.ts';
import { createStreamTimeoutController, STREAM_TIMEOUT_MS, TRANSIENT_COOLDOWN_SECONDS, TTFT_TIMEOUT_MS } from '../../shared/providers/timeout.ts';
import { isZeroQuota429, runWithKeyRotation } from '../../shared/security/keyRotation.ts';
import { resolveCandidates, type LiveCostGuard, type ModelRef } from './routerCandidates.ts';
import { runWithAgyQuota } from './agyQuotaTracker.ts';
import { parseCustomModelRef, streamCustomOpenAiChat } from './customOpenAiAdapter.ts';
import { hasNextCapableCandidate, isComplexToolTask, isWeakToolCallModel, resolveStreamPolicy } from './modelSuitability.ts';
import { resolveProviderEffort } from '../../shared/providers/effortMapping.ts';
import { continueTruncatedToolOutput } from './toolContinuation.ts';
import { getRouterSettings, markCooldown, recordFallback } from './routerState.ts';
import { classifyHealthErrorCategory, recordAttempt } from './providerHealthRanker.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';
import { observeProviderAttempt } from '../tasks/providerAttemptObserver.ts';

export { resolveCandidates, type LiveCostGuard, type ModelRef };

export interface RouteRequest {
  botId: string;
  botName: string;
  mode: 'manual' | 'auto_fallback' | 'free_pool';
  primary: ModelRef | null;
  fallbacks: ModelRef[];
  freePoolIds: string[];
  useOpenRouterFreeAuto: boolean;
  params: StreamParams;
  messages: ChatMessage[];
  taskId?: string;
  executionId?: string;
  completedOperationIds?: string[];
  recoveryBudget?: { used: number; max: number };
  liveCostGuard?: LiveCostGuard;
  excludeModelKeys?: string[];
  ttftTimeoutMs?: number;
}

export type RouterEvent =
  | { type: 'phase'; phase: 'WAITING_FOR_PROVIDER' | 'PROVIDER_TIMEOUT' | 'RECOVERING' | 'FALLBACK_ACTIVE'; provider: ProviderId; modelId: string }
  | { type: 'meta'; provider: ProviderId; modelId: string; mode: RouteRequest['mode'] }
  | { type: 'fallback'; fromModel: string; toModel: string; provider: ProviderId; reason: string }
  | { type: 'provider_attempt'; status: 'started' | 'completed' | 'failed'; provider: ProviderId; modelId: string; executionId: string; attempt: number; startTime: string; endTime?: string; durationMs?: number; finishReason?: string; errorCategory?: string; httpStatus?: number; safeErrorMessage?: string }
  | { type: 'delta'; text: string; replace?: boolean }
  | {
      type: 'done';
      provider: ProviderId;
      modelId: string;
      finishReason?: NormalizedFinishReason;
      completionState?: StreamCompletionState;
      rawFinishReason?: string;
      truncated?: boolean;
      usage?: UsageMetadata;
      continuations?: number;
      recoveryAttempts?: number;
    }
  | { type: 'error'; message: string; failureKind?: ProviderFailureKind; recoveryAttempts?: number };

const MAX_CONTINUATIONS = 3;
const CONTINUATION_PROMPT = 'Continue directly from the exact point where your previous message stopped. Do NOT repeat any text you already wrote.';

async function runSingleCandidate(
  ref: ModelRef, messages: ChatMessage[], params: StreamParams, timeoutMs: number,
  onDelta: (text: string) => void, externalSignal?: AbortSignal, ttftTimeoutMs = TTFT_TIMEOUT_MS,
  policyInfo?: { tier: string; thinkingLevel: string },
): Promise<StreamResult> {
  const minTimeout = ref.provider === 'gemini' || ref.provider === 'openrouter' ? STREAM_TIMEOUT_MS : 60000;
  const effectiveTotalTimeoutMs = Math.max(timeoutMs, minTimeout);
  const timeout = createStreamTimeoutController(effectiveTotalTimeoutMs, ttftTimeoutMs, externalSignal);
  const streamTrace: StreamTrace = { sseBytes: 0, sseComments: 0, thoughtChunks: 0, dataChunks: 0 };
  const startedAt = Date.now();
  let emitted = false;
  const wrappedOnDelta = (text: string) => { if (text) { emitted = true; timeout.markFirstToken(); } onDelta(text); };
  const logAttemptOutcome = (outcome: 'ok' | 'fail', detail?: string, statusOverride?: number) => {
    const httpStatus = streamTrace.httpStatus ?? statusOverride ?? 'n/a';
    const tier = policyInfo?.tier ?? 'standard';
    const thinkingLevel = policyInfo?.thinkingLevel ?? 'auto';
    console.log(
      `[router-attempt] outcome=${outcome} provider=${ref.provider} model=${ref.modelId} tier=${tier} thinkingLevel=${thinkingLevel} httpStatus=${httpStatus} elapsedMs=${Date.now() - startedAt} bytesReceived=${streamTrace.sseBytes} sseComments=${streamTrace.sseComments} dataChunks=${streamTrace.dataChunks} thoughtChunks=${streamTrace.thoughtChunks}${detail ? ` reason="${detail.slice(0, 180)}"` : ''}`,
    );
  };
  try {
    const customRef = parseCustomModelRef(ref.modelId);
    if (customRef) {
      const cRes = await streamCustomOpenAiChat({
        endpointId: customRef.endpointId,
        upstreamModel: customRef.upstreamModel,
        messages,
        temperature: params.temperature,
        maxTokens: params.maxTokens,
        signal: timeout.signal,
        onDelta: wrappedOnDelta,
      });
      if (!cRes.ok) throw new ProviderCallError(cRes.error || 'Custom OpenAI endpoint error.', true);
      logAttemptOutcome('ok', 'stop');
      return { finishReason: 'stop', rawFinishReason: 'stop', truncated: false };
    }
    const result = await runWithKeyRotation(ref.provider, async (key) => {
      if (ref.provider === 'gemini') return streamGemini(key, ref.modelId, messages, params, wrappedOnDelta, timeout.signal, () => timeout.markActivity(), streamTrace);
      if (ref.provider === 'groq') return streamGroq(key, ref.modelId, messages, params, wrappedOnDelta, timeout.signal, () => timeout.markActivity(), streamTrace);
      if (ref.provider === 'openrouter') return streamOpenRouter(key, ref.modelId, messages, params, wrappedOnDelta, timeout.signal, () => timeout.markActivity(), streamTrace);
      if (ref.provider === 'ollama') return streamOllama(ref.modelId, messages, params, wrappedOnDelta, timeout.signal, () => timeout.markActivity(), streamTrace);
      return runWithAgyQuota(() => streamAntigravity(ref.modelId, messages, wrappedOnDelta, timeout.signal, params.effort)).catch((e) => {
        if (e instanceof ProviderCallError) throw e;
        const meta = e as { status?: number; retryable?: boolean };
        throw new ProviderCallError(e instanceof Error ? e.message : String(e), Boolean(meta.retryable), meta.status);
      });
    }, () => emitted, {
      modelId: ref.modelId,
      skipKeyCooldownOn429:
        ref.provider === 'openrouter' &&
        (ref.modelId.endsWith(':free') || ref.modelId === 'openrouter/free'),
    });
    logAttemptOutcome('ok', result.rawFinishReason ?? result.finishReason);
    return result;
  } catch (err) {
    const errStatus = err instanceof ProviderCallError ? err.status : undefined;
    const errMsg = err instanceof Error ? err.message : String(err);
    if (killSwitch.isStopped()) {
      logAttemptOutcome('fail', 'emergency_stop', errStatus);
      throw new ProviderCallError('Emergency Stop active — provider request cancelled.', false, undefined, undefined, 'emergency_stop');
    }
    if (timeout.wasExternallyAborted() || externalSignal?.aborted) {
      logAttemptOutcome('fail', 'cancelled', errStatus);
      throw new ProviderCallError(`Request cancelled by user for "${ref.provider} / ${ref.modelId}".`, false, undefined, undefined, 'cancelled');
    }
    if (timeout.didTtftTimeout()) {
      logAttemptOutcome('fail', `ttft_timeout_${Math.round(ttftTimeoutMs / 1000)}s`, 504);
      throw new ProviderCallError(`TTFT timed out (${Math.round(ttftTimeoutMs / 1000)}s) for "${ref.provider} / ${ref.modelId}".`, true, 504, undefined, 'timeout');
    }
    if (timeout.didTotalTimeout()) {
      logAttemptOutcome('fail', `total_timeout_${Math.round(effectiveTotalTimeoutMs / 1000)}s`, 504);
      throw new ProviderCallError(`${ref.provider} stream timed out (${Math.round(effectiveTotalTimeoutMs / 1000)}s) for "${ref.modelId}".`, true, 504, undefined, 'timeout');
    }
    logAttemptOutcome('fail', errMsg, errStatus);
    throw err;
  } finally {
    timeout.cleanup();
  }
}

export async function routeChatStream(req: RouteRequest, emit: (event: RouterEvent) => void, externalSignal?: AbortSignal): Promise<void> {
  const settings = getRouterSettings();
  const isComplex = isComplexToolTask(req.messages);
  let candidates: ModelRef[];
  try { candidates = await resolveCandidates({ ...req, preferCapableToolModels: isComplex }, settings.maxAttempts); } catch (err) {
    emit({ type: 'error', message: err instanceof Error ? err.message : 'Routing failed.', failureKind: 'provider_error' });
    return;
  }

  let previousFailed: { model: string; reason: string } | null = null;
  let candidateMessages = req.messages;
  const visitedCandidates = new Set<string>();
  let recoveryAttempts = req.recoveryBudget?.used ?? 0;
  let providerAttempt = 0;
  const maxRecoveryAttempts = req.recoveryBudget?.max ?? MAX_SHARED_RECOVERY_ATTEMPTS;
  const syncBudget = () => { if (req.recoveryBudget) req.recoveryBudget.used = recoveryAttempts; };
  const attemptsByModel = new Map<string, number>();
  const runObservedCandidate = async (ref: ModelRef, messages: ChatMessage[], params: StreamParams, onDelta: (text: string) => void, signal?: AbortSignal, _hasFallback = false): Promise<StreamResult> => {
    const modelKey = `${ref.provider}:${ref.modelId}`;
    const modelAttempt = (attemptsByModel.get(modelKey) ?? 0) + 1;
    attemptsByModel.set(modelKey, modelAttempt);
    const fastTask = req.botId.startsWith('workflow-');
    const policy = resolveStreamPolicy(ref, params.effort, { fastTask, complexToolTask: isComplex });
    const effortPlan = resolveProviderEffort(ref.provider, ref.modelId, params.effort, fastTask ? 'fast' : 'chat');
    const thinkingLevel = effortPlan.geminiThinkingLevel ?? effortPlan.effectiveEffort;
    const ttftMs = req.ttftTimeoutMs ?? policy.idleTimeoutMs;
    const totalMs = Math.max(settings.requestTimeoutMs, policy.totalTimeoutMs);
    console.log(`[router-attempt] task=${req.taskId ?? 'n/a'} provider=${ref.provider} model=${ref.modelId} tier=${policy.tier} thinkingLevel=${thinkingLevel} modelAttempt=${modelAttempt} totalAttempt=${providerAttempt + 1} idleMs=${ttftMs} totalMs=${totalMs}`);
    return observeProviderAttempt({ provider: ref.provider, modelId: ref.modelId, executionId: req.executionId ?? modelKey, attempt: ++providerAttempt, signal, emit,
      run: () => runSingleCandidate(ref, messages, params, totalMs, onDelta, signal, ttftMs, { tier: policy.tier, thinkingLevel }) });
  };

  let replaceNextStream = false;
  for (let i = 0; i < candidates.length; i++) {
    if (killSwitch.isStopped()) {
      emit({ type: 'error', message: 'Emergency Stop active — provider recovery halted.', failureKind: 'emergency_stop', recoveryAttempts });
      return;
    }
    const candidate = candidates[i];
    const candidateKey = `${candidate.provider}:${candidate.modelId}`;
    if (visitedCandidates.has(candidateKey)) continue;
    visitedCandidates.add(candidateKey);
    const label = `${candidate.provider} / ${candidate.modelId}`;
    const executionId = req.executionId ?? `${candidate.provider}:${candidate.modelId}:${i + 1}`;
    let emittedTokens = false;
    let emittedChars = 0;

    emit({ type: 'phase', phase: 'WAITING_FOR_PROVIDER', provider: candidate.provider, modelId: candidate.modelId });
    if (previousFailed) {
      emit({ type: 'fallback', fromModel: previousFailed.model, toModel: label, provider: candidate.provider, reason: previousFailed.reason });
      emit({ type: 'phase', phase: 'FALLBACK_ACTIVE', provider: candidate.provider, modelId: candidate.modelId });
    }
    emit({ type: 'meta', provider: candidate.provider, modelId: candidate.modelId, mode: req.mode });

    try {
      let accumulated = '';
      const attemptStartedAt = Date.now();
      let firstTokenTtftMs: number | undefined;
      let result = await runObservedCandidate(candidate, candidateMessages, req.params, (text) => {
        if (!emittedTokens && text) firstTokenTtftMs = Date.now() - attemptStartedAt;
        emittedTokens = true;
        emittedChars += text.length;
        accumulated += text;
        if (replaceNextStream) { replaceNextStream = false; emit({ type: 'delta', text, replace: true }); }
        else emit({ type: 'delta', text });
      }, externalSignal, i + 1 < candidates.length);
      recordAttempt(candidate.provider, candidate.modelId, { ok: true, ttftMs: firstTokenTtftMs ?? (Date.now() - attemptStartedAt) });

      const outcome = classifyStreamOutcome(result, accumulated, Boolean(externalSignal?.aborted), label);
      if (outcome) {
        if (outcome.kind === 'cancelled') { emit({ type: 'error', message: outcome.message, failureKind: 'cancelled', recoveryAttempts }); return; }
        if (outcome.kind === 'incomplete_computer_tool') {
          logNativeFunctionDiagnostic({ botId: req.botId, taskId: req.taskId, executionId, provider: candidate.provider, modelId: candidate.modelId, result, chars: accumulated.length, dispatched: false, action: 'hard_fail_length_truncated' });
          emit({ type: 'error', message: `${outcome.message} Recovery is not attempted for a provider length limit.`, failureKind: outcome.kind, recoveryAttempts });
          return;
        }
        if (outcome.kind === 'malformed_function_call_partial' || (outcome.kind === 'invalid_function_call' && !outcome.allowFallback)) {
          const uncertain = Boolean(req.taskId && operationLifecycle.hasUncertainTaskOperation(req.taskId));
          logNativeFunctionDiagnostic({ botId: req.botId, taskId: req.taskId, executionId, provider: candidate.provider, modelId: candidate.modelId, result, chars: accumulated.length, dispatched: false, action: uncertain ? 'blocked_uncertain_ledger' : 'bounded_recovery' });
          if (!uncertain && recoveryAttempts < maxRecoveryAttempts && !externalSignal?.aborted && !killSwitch.isStopped()) {
            const recovered = await recoverPartialFunctionCall({
              primary: candidate,
              fallback: candidates[i + 1] && !visitedCandidates.has(`${candidates[i + 1].provider}:${candidates[i + 1].modelId}`) ? candidates[i + 1] : undefined,
              messages: candidateMessages, partialText: accumulated, taskId: req.taskId, executionId,
              completedOperationIds: req.completedOperationIds, usedAttempts: recoveryAttempts, maxAttempts: maxRecoveryAttempts,
              signal: externalSignal, isStopped: () => killSwitch.isStopped(),
              generate: (target, messages, onDelta, signal) => runObservedCandidate(target, messages, req.params, onDelta, signal),
            });
            recoveryAttempts += recovered.attempts;
            syncBudget();
            if (recovered.status === 'recovered' && recovered.text && recovered.target && recovered.streamResult) {
              if (recovered.target.provider !== candidate.provider || recovered.target.modelId !== candidate.modelId) {
                emit({ type: 'fallback', fromModel: label, toModel: `${recovered.target.provider} / ${recovered.target.modelId}`, provider: recovered.target.provider, reason: 'Gemini native function call was malformed; recovered a complete text-tag call without dispatching partial calls.' });
                recordFallback({ botId: req.botId, botName: req.botName, fromModel: label, toModel: `${recovered.target.provider} / ${recovered.target.modelId}`, provider: recovered.target.provider, reason: outcome.message, status: 'success' });
              }
              logProviderRecoveryEvent({ botId: req.botId, taskId: req.taskId, executionId, provider: recovered.target.provider, modelId: recovered.target.modelId, failureKind: outcome.kind, finishReason: recovered.streamResult.finishReason, rawFinishReason: recovered.streamResult.rawFinishReason, chars: recovered.text.length, attempt: recoveryAttempts, maxAttempts: maxRecoveryAttempts, action: 'recovered_validated_text_tag' });
              emit({ type: 'meta', provider: recovered.target.provider, modelId: recovered.target.modelId, mode: req.mode });
              // Recovery replaces the failed turn for parser consumers; it is not appended.
              emit({ type: 'delta', text: recovered.text, replace: true });
              emit({ type: 'done', provider: recovered.target.provider, modelId: recovered.target.modelId, finishReason: recovered.streamResult.finishReason, completionState: recovered.streamResult.completionState ?? resolveCompletionState(recovered.streamResult.finishReason), rawFinishReason: recovered.streamResult.rawFinishReason, truncated: recovered.streamResult.truncated, usage: recovered.streamResult.usage, recoveryAttempts });
              return;
            }
            if (recovered.status === 'stopped') {
              const failureKind = killSwitch.isStopped() ? 'emergency_stop' : 'cancelled';
              emit({ type: 'error', message: killSwitch.isStopped() ? 'Emergency Stop active — provider recovery halted.' : 'Request cancelled during malformed function recovery.', failureKind, recoveryAttempts });
              return;
            }
          }
          logProviderRecoveryEvent({ botId: req.botId, taskId: req.taskId, executionId, provider: candidate.provider, modelId: candidate.modelId, failureKind: outcome.kind, finishReason: result.finishReason, rawFinishReason: result.rawFinishReason, chars: accumulated.length, attempt: recoveryAttempts, maxAttempts: maxRecoveryAttempts, action: uncertain ? 'hard_fail_uncertain_operations' : 'hard_fail_recovery_exhausted' });
          emit({ type: 'error', message: `${outcome.message} Recovery attempts: ${recoveryAttempts}/${maxRecoveryAttempts}. No incomplete provider call was dispatched.`, failureKind: outcome.kind, recoveryAttempts });
          return;
        }
        if (outcome.kind === 'malformed_function_call_empty' || outcome.kind === 'invalid_function_call') {
          logProviderRecoveryEvent({ botId: req.botId, taskId: req.taskId, executionId, provider: candidate.provider, modelId: candidate.modelId, failureKind: outcome.kind, finishReason: result.finishReason, rawFinishReason: result.rawFinishReason, chars: 0, attempt: recoveryAttempts + 1, maxAttempts: maxRecoveryAttempts, action: 'recover_or_fallback' });
          const cooldownTag = outcome.kind === 'malformed_function_call_empty' ? 'MALFORMED_FUNCTION_CALL' : 'INVALID_FUNCTION_CALL';
          throw new ProviderCallError(outcome.message, true, undefined, cooldownTag, outcome.kind);
        }
        console.log('[router-empty-response]', { provider: candidate.provider, modelId: candidate.modelId, finishReason: result.finishReason, rawFinishReason: result.rawFinishReason, promptTokens: result.usage?.promptTokens, completionTokens: result.usage?.completionTokens, aborted: false });
        throw new ProviderCallError(outcome.message, true, undefined, result.finishReason === 'length' ? 'Empty MAX_TOKENS response' : undefined, 'provider_error');
      }

      if ((result.finishReason === 'length' || result.finishReason === 'interrupted') && hasIncompleteComputerToolTag(accumulated)) {
        const rawReason = result.rawFinishReason ?? result.finishReason;
        console.log('[router-truncated-tool]', { provider: candidate.provider, modelId: candidate.modelId, stage: 'tool_args_generation', finishReason: rawReason, chars: accumulated.length });
        const nextCandidate = candidates[i + 1];
        const nextUnvisited = Boolean(nextCandidate && !visitedCandidates.has(`${nextCandidate.provider}:${nextCandidate.modelId}`));
        const shouldFallbackFirst = isWeakToolCallModel(result.resolvedModelId || candidate.modelId) && hasNextCapableCandidate(candidates, i + 1, visitedCandidates) && !externalSignal?.aborted && !killSwitch.isStopped();
        if (shouldFallbackFirst) {
          previousFailed = { model: label, reason: `Weak model truncated <computer_tool> (${rawReason}); falling back to stronger candidate.` };
          replaceNextStream = true;
          continue;
        }
        if (!externalSignal?.aborted && !killSwitch.isStopped() && (candidate.provider === 'gemini' || candidate.provider === 'openrouter')) {
          const cont = await continueTruncatedToolOutput({
            candidate, messages: req.messages, params: req.params, accumulated, initialResult: result,
            maxAttempts: 2, signal: externalSignal,
            runCandidate: (ref, msgs, p, onD, sig) => runObservedCandidate(ref, msgs, p, onD, sig),
          });
          if (cont.recovered) {
            accumulated = cont.text;
            result = cont.result;
            emit({ type: 'delta', text: cont.text, replace: true });
            emit({ type: 'done', provider: candidate.provider, modelId: candidate.modelId, finishReason: result.finishReason, completionState: result.completionState ?? resolveCompletionState(result.finishReason), rawFinishReason: result.rawFinishReason, truncated: result.truncated, usage: result.usage, continuations: cont.attempts, recoveryAttempts });
            return;
          }
        }
        if (nextUnvisited && !externalSignal?.aborted && !killSwitch.isStopped()) {
          previousFailed = { model: label, reason: `Truncated <computer_tool> (${rawReason}); falling back to next candidate.` };
          replaceNextStream = true;
          continue;
        }
        emit({ type: 'error', message: `Computer Use call rejected: A Computer Use tag is incomplete (truncated by ${rawReason} on ${label}). No tool was executed. Reduce payload/slide complexity or increase maxTokens.`, failureKind: 'incomplete_computer_tool', recoveryAttempts });
        return;
      }

      let continuations = 0;
      const canContinue = candidate.provider === 'gemini' || candidate.provider === 'openrouter';
      while (canContinue && !externalSignal?.aborted && !killSwitch.isStopped() && accumulated.length > 0 && (result.finishReason === 'length' || result.finishReason === 'interrupted') && continuations < MAX_CONTINUATIONS) {
        continuations += 1;
        let contRaw = '';
        const contMessages: ChatMessage[] = [...req.messages, { role: 'assistant', content: accumulated }, { role: 'user', content: CONTINUATION_PROMPT }];
        try {
          result = await runObservedCandidate(candidate, contMessages, req.params, (chunk) => { contRaw += chunk; }, externalSignal);
          const merged = mergeContinuationText(accumulated, contRaw);
          accumulated = merged.merged;
          if (merged.added) { emittedTokens = true; emit({ type: 'delta', text: merged.added }); } else break;
        } catch (contErr) {
          if (killSwitch.isStopped() || externalSignal?.aborted) throw contErr;
          const fallbackReason = result.finishReason === 'length' ? 'length' : 'interrupted';
          result = { ...result, finishReason: fallbackReason, completionState: resolveCompletionState(fallbackReason), truncated: true };
          break;
        }
      }

      if (previousFailed) recordFallback({ botId: req.botId, botName: req.botName, fromModel: previousFailed.model, toModel: label, provider: candidate.provider, reason: previousFailed.reason, status: 'success' });
      emit({ type: 'done', provider: candidate.provider, modelId: candidate.modelId, finishReason: result.finishReason, completionState: result.completionState ?? resolveCompletionState(result.finishReason), rawFinishReason: result.rawFinishReason, truncated: result.truncated, usage: result.usage, continuations, recoveryAttempts });
      return;
    } catch (err) {
      const classified = classifyProviderError(err, Boolean(externalSignal?.aborted), killSwitch.isStopped());
      if (classified.kind === 'timeout') emit({ type: 'phase', phase: 'PROVIDER_TIMEOUT', provider: candidate.provider, modelId: candidate.modelId });
      const reason = classified.kind === 'emergency_stop'
        ? 'Emergency Stop active — provider recovery halted.'
        : classified.kind === 'timeout' && !(err instanceof ProviderCallError)
          ? `Request timed out for "${label}". Click Retry or switch model.`
          : err instanceof Error ? err.message : 'Unknown provider error';

      if (classified.kind !== 'emergency_stop' && classified.kind !== 'cancelled') {
        recordAttempt(candidate.provider, candidate.modelId, { ok: false, errorCategory: classifyHealthErrorCategory(err, reason) });
      }
      if (previousFailed) recordFallback({ botId: req.botId, botName: req.botName, fromModel: previousFailed.model, toModel: label, provider: candidate.provider, reason, status: 'failed' });
      if (classified.kind === 'emergency_stop' || classified.kind === 'cancelled') {
        emit({ type: 'error', message: reason, failureKind: classified.kind, recoveryAttempts });
        return;
      }

      if (classified.kind === 'malformed_function_call_empty' || classified.kind === 'invalid_function_call') {
        recoveryAttempts += 1;
        syncBudget();
        if (recoveryAttempts >= maxRecoveryAttempts) {
          markCooldown(candidateKey, classified.cooldownReason, TRANSIENT_COOLDOWN_SECONDS);
          const tag = classified.kind === 'malformed_function_call_empty' ? 'MALFORMED_FUNCTION_CALL' : 'INVALID_FUNCTION_CALL';
          emit({ type: 'error', message: `${tag}: provider recovery exhausted after ${recoveryAttempts} bounded attempt(s). No Computer Use call was dispatched.`, failureKind: classified.kind, recoveryAttempts });
          return;
        }
        candidateMessages = [...req.messages, { role: 'user', content: buildProviderRecoveryPrompt({ failureKind: classified.kind, taskId: req.taskId, executionId, completedOperationIds: req.completedOperationIds, attempt: recoveryAttempts, maxAttempts: maxRecoveryAttempts }) }];
      }

      const cooldownFor = () => (classified.isMissingModel || (classified.kind === 'http_429' && isZeroQuota429(reason)))
        ? Math.max(settings.cooldownSeconds, 3600)
        : classified.isFastTransient
          ? TRANSIENT_COOLDOWN_SECONDS
          : settings.cooldownSeconds;
      const nextCandidate = candidates[i + 1];
      const nextUnvisited = Boolean(nextCandidate && !visitedCandidates.has(`${nextCandidate.provider}:${nextCandidate.modelId}`));
      const isAuthOrBilling = err instanceof ProviderCallError && (err.status === 401 || err.status === 402 || err.status === 403);
      const canCrossProviderFallback = isAuthOrBilling && Boolean(nextCandidate && nextCandidate.provider !== candidate.provider);
      const isOpenRouterModelBadRequest =
        candidate.provider === 'openrouter' &&
        err instanceof ProviderCallError &&
        err.status === 400;
      const candidatePolicy = resolveStreamPolicy(candidate, req.params.effort, {
        fastTask: req.botId.startsWith('workflow-'),
        complexToolTask: isComplex,
      });
      const blockedSilentDowngrade =
        !candidatePolicy.allowSilentDowngrade && classified.kind === 'timeout';
      const isShortOrTransportBreak =
        emittedChars < 80 ||
        (err instanceof ProviderCallError && (err.failureKind === 'transport_error' || err.failureKind === 'timeout'));
      const canFallback =
        !externalSignal?.aborted &&
        !killSwitch.isStopped() &&
        (!emittedTokens || isShortOrTransportBreak) &&
        nextUnvisited &&
        !blockedSilentDowngrade &&
        (classified.retryable || classified.isMissingModel || canCrossProviderFallback || isOpenRouterModelBadRequest);
      if (canFallback) {
        if (emittedTokens) replaceNextStream = true;
        emit({ type: 'phase', phase: 'RECOVERING', provider: candidate.provider, modelId: candidate.modelId });
      }
      if (!canFallback) {
        if ((classified.retryable || classified.isMissingModel || isOpenRouterModelBadRequest) && (!emittedTokens || isShortOrTransportBreak)) {
          markCooldown(candidateKey, classified.cooldownReason, cooldownFor());
        }
        const message = previousFailed
          ? `${reason} (Previous failure on ${previousFailed.model}: ${previousFailed.reason})`
          : reason;
        emit({ type: 'error', message, failureKind: classified.kind, recoveryAttempts });
        return;
      }

      markCooldown(candidateKey, classified.cooldownReason, cooldownFor());
      previousFailed = { model: label, reason };
    }
  }
}
