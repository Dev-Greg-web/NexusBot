import type { ProviderId } from '../contracts/types.ts';
import type { ProviderFailureKind, StreamResult } from './completion.ts';
import { ProviderCallError } from './sse.ts';
import type { ChatMessage } from './streamers.ts';
import { parseComputerToolCallsDetailed, stripComputerToolTags } from '../../modules/computer-use/computerUseToolCalls.ts';
export const MAX_SHARED_RECOVERY_ATTEMPTS = 2;
export type { ProviderFailureKind } from './completion.ts';
export interface StreamOutcomeClassification {
  kind: ProviderFailureKind;
  retryable: boolean;
  allowFallback: boolean;
  message: string;
}

export interface ProviderErrorClassification {
  kind: ProviderFailureKind;
  retryable: boolean;
  status?: number;
  cooldownReason: string;
  isFastTransient: boolean;
  isMissingModel: boolean;
}

export function redactProviderErrorMessage(text: string): string {
  return text
    .replace(/(api[_-]?key|token|password|secret)(\s*[=:]\s*['"]?)[^\s,'"}]+/gi, '$1$2[REDACTED]')
    .replace(/\b(sk-[a-zA-Z0-9_-]{8,}|AIza[0-9A-Za-z_-]{8,}|Bearer\s+[a-zA-Z0-9._-]{12,})\b/g, '[REDACTED]')
    .slice(0, 240);
}

export function classifyStreamOutcome(
  result: StreamResult,
  accumulatedText: string,
  externalAborted: boolean,
  providerLabel?: string,
): StreamOutcomeClassification | null {
  const label = providerLabel ? ` (${providerLabel})` : '';
  const rawUpper = result.rawFinishReason?.trim().toUpperCase() ?? '';

  if (externalAborted) {
    return { kind: 'cancelled', retryable: false, allowFallback: false, message: 'Request cancelled before recovery could complete.' };
  }

  if (rawUpper === 'MALFORMED_FUNCTION_CALL') {
    if (result.truncated || result.finishReason === 'length') {
      return {
        kind: 'incomplete_computer_tool',
        retryable: false,
        allowFallback: false,
        message: `Provider ended MALFORMED_FUNCTION_CALL with a length/truncation signal${label}. No partial call was dispatched.`,
      };
    }
    if (accumulatedText.length === 0) {
      return {
        kind: 'malformed_function_call_empty',
        retryable: true,
        allowFallback: true,
        message: `Provider returned MALFORMED_FUNCTION_CALL with 0 usable text characters${label}.`,
      };
    }
    return {
      kind: 'malformed_function_call_partial',
      retryable: false,
      allowFallback: false,
      message: `Provider returned MALFORMED_FUNCTION_CALL after partial output${label}. Partial calls were not dispatched.`,
    };
  }

  if (result.nativeToolCallDetected || result.finishReason === 'tool_calls') {
    const names = result.nativeToolCallNames?.length ? ` [${result.nativeToolCallNames.slice(0, 4).join(', ')}]` : '';
    if (accumulatedText.length === 0) {
      return {
        kind: 'invalid_function_call',
        retryable: true,
        allowFallback: true,
        message: `Provider returned an unsupported native function call${names} with 0 usable text characters${label}.`,
      };
    }
    return {
      kind: 'invalid_function_call',
      retryable: false,
      allowFallback: false,
      message: `Provider returned an unsupported native function call${names} after partial output${label}. Call was not dispatched.`,
    };
  }

  if (accumulatedText.length === 0 && result.finishReason !== 'content_filter') {
    if (externalAborted || result.finishReason === 'cancelled') {
      return {
        kind: 'cancelled',
        retryable: false,
        allowFallback: false,
        message: 'Request cancelled before the model returned content.',
      };
    }
    return {
      kind: 'provider_error',
      retryable: true,
      allowFallback: true,
      message: `Model${label ? ` "${providerLabel}"` : ''} returned an empty response (finishReason: ${result.rawFinishReason ?? result.finishReason}, 0 chars).`,
    };
  }

  return null;
}

export function classifyProviderError(
  err: unknown,
  externalAborted: boolean,
  emergencyStopped: boolean,
): ProviderErrorClassification {
  const isRawAbort = err instanceof Error && (err.name === 'AbortError' || /operation was aborted/i.test(err.message));
  const rawMessage = err instanceof Error ? err.message : 'Unknown provider error';
  const status = err instanceof ProviderCallError ? err.status : undefined;
  const isMissingModel = status === 404;
  if (emergencyStopped) {
    return { kind: 'emergency_stop', retryable: false, status, cooldownReason: 'Emergency Stop active', isFastTransient: false, isMissingModel: false };
  }
  if (externalAborted) {
    return { kind: 'cancelled', retryable: false, status, cooldownReason: 'Request cancelled', isFastTransient: false, isMissingModel: false };
  }

  let kind: ProviderFailureKind;
  if (err instanceof ProviderCallError && err.failureKind) {
    kind = err.failureKind;
  } else if (status === 413 || /request too large|tokens per minute|payload too large/i.test(rawMessage)) {
    kind = 'http_429';
  } else if (status === 429) {
    kind = 'http_429';
  } else if (status === 503) {
    kind = 'http_503';
  } else if (status === 504 || isRawAbort || /timed out/i.test(rawMessage)) {
    kind = 'timeout';
  } else if (status === 502 || status === 529 || /network error|stream interrupted|econnreset|fetch failed/i.test(rawMessage)) {
    kind = 'transport_error';
  } else {
    kind = 'provider_error';
  }
  const isPayloadLimit = status === 413 || /request too large|tokens per minute|payload too large/i.test(rawMessage);
  const retryable = isRawAbort || isPayloadLimit || (err instanceof ProviderCallError ? err.retryable : false);
  const cooldownReason = err instanceof ProviderCallError ? err.cooldownReason ?? rawMessage : rawMessage;
  const isFastTransient = isPayloadLimit || kind === 'http_503' || kind === 'timeout' || kind === 'transport_error' || isRawAbort;
  return { kind, retryable, status, cooldownReason, isFastTransient, isMissingModel };
}

export function buildProviderRecoveryPrompt(opts: {
  failureKind: ProviderFailureKind;
  taskId?: string;
  executionId?: string;
  completedOperationIds?: string[];
  attempt: number;
  maxAttempts: number;
}): string {
  const header = opts.failureKind === 'invalid_function_call'
    ? 'PROVIDER_RECOVERY: the previous provider emitted an unsupported native function call without a usable result.'
    : 'PROVIDER_RECOVERY: the previous provider returned MALFORMED_FUNCTION_CALL without a usable result.';
  const lines = [
    header,
    `Recovery attempt ${opts.attempt}/${opts.maxAttempts}.`,
  ];
  if (opts.taskId || opts.executionId) {
    lines.push(`Context IDs: taskId=${opts.taskId ?? 'n/a'}, executionId=${opts.executionId ?? 'n/a'}.`);
  }
  lines.push('Continue the same task from the supplied conversation and prior tool results. Do not repeat any operation already reported successful.');
  if (opts.completedOperationIds && opts.completedOperationIds.length > 0) {
    lines.push(`Already completed operations (DO NOT re-dispatch): ${opts.completedOperationIds.slice(0, 12).join(', ')}.`);
  }
  lines.push('The malformed/unsupported provider call was not dispatched by NEXUS. Replace the failed tool-call output with the complete set of still-required Computer Use text-tag calls, using the existing contract and supplied tool results. Return only complete, schema-valid tags; never repeat operations listed as completed.');
  lines.push('Do not invent missing values. If a valid call cannot be formed from the available context, explain that briefly without emitting a tool tag.');
  return lines.join(' ');
}

export interface PartialFunctionRecoveryTarget { provider: ProviderId; modelId: string; }
export interface PartialFunctionRecoveryResult {
  status: 'recovered' | 'failed' | 'stopped';
  text?: string;
  target?: PartialFunctionRecoveryTarget;
  attempts: number;
  reason?: string;
  streamResult?: StreamResult;
}

export async function recoverPartialFunctionCall(opts: {
  primary: PartialFunctionRecoveryTarget;
  fallback?: PartialFunctionRecoveryTarget;
  messages: ChatMessage[];
  partialText: string;
  taskId?: string;
  executionId: string;
  completedOperationIds?: string[];
  knownTools?: Set<string>;
  usedAttempts: number;
  maxAttempts: number;
  signal?: AbortSignal;
  isStopped: () => boolean;
  generate: (target: PartialFunctionRecoveryTarget, messages: ChatMessage[], onDelta: (text: string) => void, signal?: AbortSignal) => Promise<StreamResult>;
}): Promise<PartialFunctionRecoveryResult> {
  const targets = [opts.primary, opts.fallback].filter((target, index, list): target is PartialFunctionRecoveryTarget =>
    Boolean(target) && list.findIndex((candidate) => candidate?.provider === target?.provider && candidate?.modelId === target?.modelId) === index);
  const attempts = Math.min(MAX_SHARED_RECOVERY_ATTEMPTS, targets.length, Math.max(0, opts.maxAttempts - opts.usedAttempts));
  let reason = 'No complete text-tag tool call was returned.';
  for (let index = 0; index < attempts; index++) {
    if (opts.signal?.aborted || opts.isStopped()) return { status: 'stopped', attempts: index };
    const target = targets[index];
    const attempt = opts.usedAttempts + index + 1;
    const messages: ChatMessage[] = [
      ...opts.messages,
      { role: 'assistant', content: opts.partialText },
      { role: 'user', content: buildProviderRecoveryPrompt({ failureKind: 'malformed_function_call_partial', taskId: opts.taskId, executionId: opts.executionId, completedOperationIds: opts.completedOperationIds, attempt, maxAttempts: opts.maxAttempts }) },
    ];
    let text = '';
    try {
      const result = await opts.generate(target, messages, (chunk) => { text += chunk; }, opts.signal);
      if (opts.signal?.aborted || opts.isStopped()) return { status: 'stopped', attempts: index + 1 };
      const parsed = parseComputerToolCallsDetailed(text, opts.knownTools);
      const onlyTags = stripComputerToolTags(text).trim() === '';
      if (result.finishReason === 'stop' && !result.truncated && !result.nativeToolCallDetected && parsed.calls.length > 0 && parsed.errors.length === 0 && onlyTags) {
        return { status: 'recovered', text, target, attempts: index + 1, streamResult: result };
      }
      reason = result.rawFinishReason?.toUpperCase() === 'MALFORMED_FUNCTION_CALL'
        ? 'Recovery response also ended with MALFORMED_FUNCTION_CALL.'
        : 'Recovery response did not contain only complete, parseable Computer Use tags.';
    } catch (error) {
      reason = error instanceof Error ? redactProviderErrorMessage(error.message) : 'Provider recovery failed.';
      const classification = classifyProviderError(error, Boolean(opts.signal?.aborted), opts.isStopped());
      if (classification.kind === 'cancelled' || classification.kind === 'emergency_stop') return { status: 'stopped', attempts: index + 1, reason };
      if (!classification.retryable && !classification.isMissingModel) return { status: 'failed', attempts: index + 1, reason };
    }
  }
  return { status: 'failed', attempts, reason };
}

export function logProviderRecoveryEvent(details: {
  botId?: string;
  taskId?: string;
  executionId?: string;
  provider?: ProviderId;
  modelId?: string;
  failureKind: ProviderFailureKind;
  finishReason?: string;
  rawFinishReason?: string;
  chars: number;
  attempt: number;
  maxAttempts: number;
  action: string;
  reason?: string;
}): void {
  console.warn('[router-provider-recovery]', {
    botId: details.botId,
    taskId: details.taskId,
    executionId: details.executionId,
    provider: details.provider,
    modelId: details.modelId,
    failureKind: details.failureKind,
    finishReason: details.finishReason,
    rawFinishReason: details.rawFinishReason,
    chars: details.chars,
    attempt: details.attempt,
    maxAttempts: details.maxAttempts,
    action: details.action,
    ...(details.reason ? { reason: redactProviderErrorMessage(details.reason) } : {}),
  });
}

export function logNativeFunctionDiagnostic(details: {
  botId?: string; taskId?: string; executionId?: string; provider: ProviderId; modelId: string;
  result: StreamResult; chars: number; dispatched: boolean; action: string;
}): void {
  console.warn('[native-function-call-diagnostic]', {
    botId: details.botId, taskId: details.taskId, executionId: details.executionId,
    provider: details.provider, modelId: details.modelId, finishReason: details.result.rawFinishReason ?? details.result.finishReason,
    candidateIndex: details.result.candidateIndex ?? 0, partCount: details.result.partCount ?? 0,
    functionNames: details.result.nativeToolCallNames?.slice(0, 8) ?? [],
    calls: (details.result.nativeToolDiagnostics ?? []).slice(0, 8).map((call) => ({ name: call.name, argumentNames: call.argumentNames.slice(0, 16), argumentTypes: call.argumentTypes.slice(0, 16) })),
    schemaComparison: 'not available: provider request contains no native functionDeclarations; NEXUS validates text-tag schema before dispatch',
    chars: details.chars, dispatched: details.dispatched, failureKind: details.result.nativeToolCallDetected ? 'invalid_function_call' : 'malformed_function_call_partial',
    recoveryAction: details.action,
  });
}
