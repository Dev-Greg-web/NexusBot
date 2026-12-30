import { classifyProviderError, redactProviderErrorMessage } from '../../shared/providers/providerRecovery.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';

export interface ProviderAttemptObservation {
  type: 'provider_attempt'; status: 'started' | 'completed' | 'failed'; provider: ProviderId; modelId: string;
  executionId: string; attempt: number; startTime: string; endTime?: string; durationMs?: number;
  finishReason?: string; errorCategory?: string; httpStatus?: number; safeErrorMessage?: string;
}
interface AttemptResult { finishReason?: string; rawFinishReason?: string }

export async function observeProviderAttempt<T extends AttemptResult>(input: {
  provider: ProviderId; modelId: string; executionId: string; attempt: number; signal?: AbortSignal;
  emit: (event: ProviderAttemptObservation) => void; run: () => Promise<T>;
}): Promise<T> {
  const startedMs = Date.now(), startTime = new Date(startedMs).toISOString();
  input.emit({ type: 'provider_attempt', status: 'started', provider: input.provider, modelId: input.modelId, executionId: input.executionId, attempt: input.attempt, startTime });
  try {
    const result = await input.run(), endTime = new Date().toISOString();
    input.emit({ type: 'provider_attempt', status: 'completed', provider: input.provider, modelId: input.modelId, executionId: input.executionId, attempt: input.attempt, startTime, endTime, durationMs: Date.now() - startedMs, finishReason: result.rawFinishReason ?? result.finishReason });
    return result;
  } catch (error) {
    const classification = classifyProviderError(error, Boolean(input.signal?.aborted), killSwitch.isStopped());
    input.emit({ type: 'provider_attempt', status: 'failed', provider: input.provider, modelId: input.modelId, executionId: input.executionId, attempt: input.attempt, startTime, endTime: new Date().toISOString(), durationMs: Date.now() - startedMs, errorCategory: classification.kind, httpStatus: classification.status, safeErrorMessage: redactProviderErrorMessage(error instanceof Error ? error.message : 'Provider request failed.') });
    throw error;
  }
}


