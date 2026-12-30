import { hasIncompleteComputerToolTag } from '../computer-use/computerUseToolCalls.ts';
import {
  mergeContinuationText,
  type StreamResult,
} from '../../shared/providers/completion.ts';
import type { ChatMessage, StreamParams } from '../../shared/providers/streamers.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import type { ModelRef } from './routerCandidates.ts';

export interface ContinueTruncatedToolResult {
  recovered: boolean;
  text: string;
  result: StreamResult;
  attempts: number;
}

const TOOL_CONTINUATION_PROMPT =
  'Poprzedni tag <computer_tool> został ucięty przez limit tokenów. Kontynuuj dokładnie od miejsca przerwania, aby poprawnie zamknąć JSON i tag </computer_tool>. Nie powtarzaj już wygenerowanego tekstu.';

/**
 * Attempts bounded continuation of a truncated `<computer_tool>` response while
 * preserving the already accumulated text via `mergeContinuationText`.
 */
export async function continueTruncatedToolOutput(opts: {
  candidate: ModelRef;
  messages: ChatMessage[];
  params: StreamParams;
  accumulated: string;
  initialResult: StreamResult;
  maxAttempts?: number;
  signal?: AbortSignal;
  runCandidate: (
    ref: ModelRef,
    messages: ChatMessage[],
    params: StreamParams,
    onDelta: (text: string) => void,
    signal?: AbortSignal,
  ) => Promise<StreamResult>;
}): Promise<ContinueTruncatedToolResult> {
  const maxAttempts = Math.max(1, Math.min(2, opts.maxAttempts ?? 2));
  let mergedText = opts.accumulated;
  let lastResult = opts.initialResult;
  let attempts = 0;
  const contParams: StreamParams = {
    ...opts.params,
    maxTokens: Math.max(opts.params.maxTokens || 8192, 16384),
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (opts.signal?.aborted || killSwitch.isStopped()) {
      return { recovered: false, text: mergedText, result: lastResult, attempts };
    }
    attempts = attempt;
    let contRaw = '';
    const contMessages: ChatMessage[] = [
      ...opts.messages,
      { role: 'assistant', content: mergedText },
      { role: 'user', content: TOOL_CONTINUATION_PROMPT },
    ];
    try {
      lastResult = await opts.runCandidate(
        opts.candidate,
        contMessages,
        contParams,
        (chunk) => { contRaw += chunk; },
        opts.signal,
      );
    } catch (err) {
      if (killSwitch.isStopped() || opts.signal?.aborted) throw err;
      return { recovered: false, text: mergedText, result: lastResult, attempts };
    }
    if (!contRaw) break;
    const merged = mergeContinuationText(mergedText, contRaw);
    mergedText = merged.merged;
    if (!hasIncompleteComputerToolTag(mergedText)) {
      return { recovered: true, text: mergedText, result: lastResult, attempts };
    }
    if (lastResult.finishReason !== 'length' && lastResult.finishReason !== 'interrupted') {
      break;
    }
  }

  return {
    recovered: !hasIncompleteComputerToolTag(mergedText),
    text: mergedText,
    result: lastResult,
    attempts,
  };
}
