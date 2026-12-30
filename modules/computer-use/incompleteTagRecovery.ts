import { routeChatStream, type RouteRequest } from '../router/router.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { parseComputerToolCallsDetailed, type ComputerToolParseResult } from './computerUseToolCalls.ts';
import { repairCompleteMissingComputerToolClose } from './computerUseTagRepair.ts';
import { withActiveModel } from './workflowContinuation.ts';
import { mergeContinuationText } from '../../shared/providers/completion.ts';

export interface IncompleteTagRecoveryResult {
  status: 'repaired' | 'failed' | 'truncated' | 'stopped';
  rawText: string;
  parsed: ComputerToolParseResult;
  provider?: ProviderId;
  modelId?: string;
  reason?: string;
  attempts: number;
}

function safeContext(text: string, position?: number): string {
  const at = Math.max(0, Math.min(position ?? 0, text.length));
  return text.slice(Math.max(0, at - 32), Math.min(text.length, at + 72))
    .replace(/(api[_-]?key|token|password|secret)(\s*[=:]\s*['"]?)[^\s,'"}]+/gi, '$1$2[REDACTED]')
    .replace(/[\r\n\t]+/g, ' ');
}

export function logIncompleteTagDiagnostic(input: {
  taskId: string; executionId: string; provider?: ProviderId; modelId?: string;
  finishReason?: string; complete: boolean; parsed: ComputerToolParseResult; raw: string;
}): void {
  console.warn('[computer-use-invalid-tag]', {
    taskId: input.taskId, executionId: input.executionId,
    provider: input.provider, modelId: input.modelId,
    finishReason: input.finishReason ?? 'unknown', responseComplete: input.complete,
    structure: input.parsed.errors[0]?.includes('incomplete') ? 'incomplete_tag' : 'invalid_tag',
    errorPosition: input.parsed.errorPosition,
    context: safeContext(input.raw, input.parsed.errorPosition),
  });
}

export async function recoverIncompleteComputerTag(input: {
  routeConfig: Omit<RouteRequest, 'messages'>;
  messages: RouteRequest['messages'];
  rawText: string;
  parsed: ComputerToolParseResult;
  knownTools: ReadonlySet<string>;
  taskId: string;
  provider?: ProviderId;
  modelId?: string;
  finishReason?: string;
  rawFinishReason?: string;
  maxAttempts?: number;
  signal: AbortSignal;
}): Promise<IncompleteTagRecoveryResult> {
  if (!input.rawText.trim()) {
    return { status: 'failed', rawText: input.rawText, parsed: input.parsed, provider: input.provider, modelId: input.modelId, reason: 'Empty response cannot undergo text tag repair.', attempts: 0 };
  }
  if (input.finishReason === 'error' || input.rawFinishReason?.trim().toUpperCase() === 'MALFORMED_FUNCTION_CALL') {
    return { status: 'failed', rawText: input.rawText, parsed: input.parsed, provider: input.provider, modelId: input.modelId, reason: `Provider finishReason (${input.rawFinishReason ?? input.finishReason}) requires provider-level recovery, not text tag repair.`, attempts: 0 };
  }
  const isIncomplete = input.parsed.errors.some((e) => e.includes('incomplete') || e.includes('missing its closing tag'));
  if (!isIncomplete) return { status: 'failed', rawText: input.rawText, parsed: input.parsed, provider: input.provider, modelId: input.modelId, attempts: 0 };
  const maxAttempts = Math.min(2, Math.max(0, input.maxAttempts ?? 2));
  if (maxAttempts === 0) {
    return { status: 'failed', rawText: input.rawText, parsed: input.parsed, provider: input.provider, modelId: input.modelId, reason: 'Shared recovery attempt limit reached.', attempts: 0 };
  }
  const loopSignal = killSwitch.combineSignal(input.signal);
  if (killSwitch.isStopped() || input.signal.aborted) return { status: 'stopped', rawText: input.rawText, parsed: input.parsed, provider: input.provider, modelId: input.modelId, reason: 'Repair cancelled or Emergency Stop active.', attempts: 0 };
  const isTruncatedByLength = input.finishReason === 'length' || input.finishReason === 'interrupted';

  let provider = input.provider;
  let modelId = input.modelId;
  let lastRaw = input.rawText;
  let lastParsed = input.parsed;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (killSwitch.isStopped() || loopSignal.aborted) return { status: 'stopped', rawText: lastRaw, parsed: lastParsed, provider, modelId, reason: 'Repair cancelled or Emergency Stop active.', attempts: attempt - 1 };
    const sharedBudget = input.routeConfig.recoveryBudget;
    if (sharedBudget) {
      if (sharedBudget.used >= sharedBudget.max) return { status: 'failed', rawText: lastRaw, parsed: lastParsed, provider, modelId, reason: 'Shared recovery attempt limit reached.', attempts: attempt - 1 };
      sharedBudget.used += 1;
    }
    const errHint = lastParsed.errors[0] ?? 'incomplete Computer Use tag';
    const prompt = isTruncatedByLength
      ? `COMPUTER_USE_TAG_CONTINUATION (${attempt}/${maxAttempts}): poprzedni tag został ucięty (${errHint}). Kontynuuj dokładnie od miejsca przerwania, aby dokończyć JSON i domknąć </computer_tool>. Nie powtarzaj już wygenerowanego tekstu.`
      : `COMPUTER_USE_TAG_REPAIR (${attempt}/${maxAttempts}): błąd parsera: ${errHint}. Zwróć wyłącznie jeden kompletny tag w kanonicznej składni <computer_tool name="EXACT_REGISTERED_NAME">{"field":"value"}</computer_tool> (JSON w ciele tagu, NIE w atrybucie args). Nie zgaduj brakujących wartości; nie wykonuj narzędzia.`;
    let retryRaw = '';
    let retryFinish: string | undefined;
    let turnError: string | undefined;
    const nextConfig = attempt === 1 ? withActiveModel(input.routeConfig, provider, modelId) : input.routeConfig;
    await routeChatStream({
      ...nextConfig,
      messages: [...input.messages, { role: 'assistant', content: lastRaw }, { role: 'user', content: prompt }],
    }, (event) => {
      if (event.type === 'meta') { provider = event.provider; modelId = event.modelId; }
      else if (event.type === 'delta') retryRaw = event.replace ? event.text : retryRaw + event.text;
      else if (event.type === 'done') retryFinish = event.finishReason;
      else if (event.type === 'error') { retryFinish = 'error'; turnError = event.message; }
    }, loopSignal);
    if (killSwitch.isStopped() || loopSignal.aborted) return { status: 'stopped', rawText: lastRaw, parsed: lastParsed, provider, modelId, attempts: attempt };
    if (turnError) return { status: 'failed', rawText: lastRaw, parsed: lastParsed, provider, modelId, reason: `Provider repair failed: ${turnError}`, attempts: attempt };

    let candidateText = retryRaw;
    if (isTruncatedByLength) {
      const direct = `${lastRaw}${retryRaw}`;
      const directParsed = parseComputerToolCallsDetailed(direct, input.knownTools);
      candidateText = directParsed.errors.length === 0 && directParsed.calls.length > 0
        ? direct
        : mergeContinuationText(lastRaw, retryRaw).merged;
    }
    lastRaw = candidateText;
    lastParsed = parseComputerToolCallsDetailed(candidateText, input.knownTools);
    const closed = repairCompleteMissingComputerToolClose(candidateText, lastParsed, input.knownTools);
    if (closed) { lastRaw = closed.text; lastParsed = closed.parsed; }
    if (lastParsed.calls.length > 0 && lastParsed.errors.length === 0) {
      return { status: 'repaired', rawText: lastRaw, parsed: lastParsed, provider, modelId, attempts: attempt };
    }
    if (lastParsed.hasToolSyntax && lastParsed.errors.some((error) => error.includes('not a valid JSON object'))) {
      return { status: 'repaired', rawText: lastRaw, parsed: lastParsed, provider, modelId, attempts: attempt };
    }
    if (retryFinish === 'length' || retryFinish === 'interrupted') {
      return { status: 'truncated', rawText: lastRaw, parsed: lastParsed, provider, modelId, reason: `Repair response ended with ${retryFinish}.`, attempts: attempt };
    }
    if (!lastParsed.hasToolSyntax) return { status: 'failed', rawText: lastRaw, parsed: lastParsed, provider, modelId, reason: 'Repair returned no Computer Use tag.', attempts: attempt };
  }
  return { status: 'failed', rawText: lastRaw, parsed: lastParsed, provider, modelId, reason: 'Incomplete Computer Use tag remained invalid after two bounded repair attempts.', attempts: maxAttempts };
}
