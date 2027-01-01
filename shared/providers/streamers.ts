import { spawn } from 'node:child_process';
import { killProcessTreeSafe } from '../../modules/computer-use/processSpawn.ts';
import { buildSanitizedProcessEnv } from '../security/processEnv.ts';
import { fetchWithRetry } from './apiRetry.ts';
import {
  isTruncatedFinishReason,
  normalizeAntigravityExit,
  normalizeGeminiFinishReason,
  normalizeOpenRouterFinishReason,
  resolveCompletionState,
  type StreamResult,
  type UsageMetadata,
} from './completion.ts';
import { buildGeminiThinkingConfig, isGeminiThinkingModel, resolveProviderEffort, shouldOmitGeminiSamplingParams, type ReasoningEffort } from './effortMapping.ts';
import { buildAntigravityInvocation } from './antigravity.ts';
import { classifyAgyErrorStatus, parseAgyStreamJsonLine } from './antigravityStreamParser.ts';
import {
  classifyHttpError, isRetryableHttpStatus, ProviderCallError, readApiErrorMessage, readSseLines,
} from './sse.ts';
export { isRetryableHttpStatus, ProviderCallError, type ReasoningEffort };
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  images?: Array<{ mimeType: string; data: string }>;
}
export interface StreamTrace {
  httpStatus?: number;
  sseBytes: number;
  sseComments: number;
  thoughtChunks: number;
  dataChunks: number;
}
export interface StreamParams {
  temperature: number;
  maxTokens: number;
  effort?: ReasoningEffort;
}
function abortFailure(signal: AbortSignal, provider: string, modelId: string): ProviderCallError {
  if (signal.reason instanceof Error && signal.reason.name === 'TimeoutError') {
    return new ProviderCallError(`${provider} stream timed out (120s) for "${modelId}". Click Retry or switch model.`, true, 504, undefined, 'timeout');
  }
  if (signal.aborted) return new ProviderCallError(`${provider} request cancelled for "${modelId}".`, false, undefined, undefined, 'cancelled');
  return new ProviderCallError(`${provider} stream interrupted.`, true, undefined, undefined, 'transport_error');
}

function normalizeGeminiModelId(raw: string): string {
  let id = raw.trim();
  while (id.startsWith('models/')) id = id.slice('models/'.length);
  if (id.startsWith('gemini/')) id = id.slice('gemini/'.length);
  while (id.startsWith('models/')) id = id.slice('models/'.length);
  return id;
}

export async function streamGemini(
  apiKey: string,
  modelId: string,
  messages: ChatMessage[],
  params: StreamParams,
  onDelta: (text: string) => void,
  signal: AbortSignal,
  onActivity?: () => void,
  streamTrace?: StreamTrace,
): Promise<StreamResult> {
  const systemText = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
  const contents = messages.filter((m) => m.role !== 'system').map((m) => {
    const parts: Array<Record<string, unknown>> = [{ text: m.content }];
    for (const img of m.images ?? []) parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
  });

  const cleanModelId = normalizeGeminiModelId(modelId);
  const isToolMode = /<computer_tool|presentation_create/i.test(systemText);
  const isThinkingModel = isGeminiThinkingModel(cleanModelId);
  const hasExplicitMax = Number.isFinite(params.maxTokens) && params.maxTokens > 0;
  const defaultMinOutput = isToolMode && isThinkingModel ? 32768 : isThinkingModel ? 16384 : 8192;
  const maxOutputTokens = hasExplicitMax ? Math.round(params.maxTokens) : defaultMinOutput;
  const fixedSampling = shouldOmitGeminiSamplingParams(cleanModelId);
  const generationConfig: Record<string, unknown> = { maxOutputTokens };
  if (!fixedSampling) generationConfig.temperature = Number.isFinite(params.temperature) ? params.temperature : 0.7;
  const effortPlan = resolveProviderEffort('gemini', cleanModelId, params.effort ?? (isToolMode && isThinkingModel ? 'low' : undefined));
  const thinkingConfig = buildGeminiThinkingConfig(effortPlan, maxOutputTokens, isToolMode);
  if (thinkingConfig) generationConfig.thinkingConfig = thinkingConfig;
  console.log(`[gemini] model=${cleanModelId} effort=${effortPlan.effectiveEffort} supported=${effortPlan.supported} mode=${effortPlan.mode} maxOut=${maxOutputTokens}`);
  const body: Record<string, unknown> = { contents, generationConfig };
  if (systemText) body.systemInstruction = { parts: [{ text: systemText }] };
  let res: Response;
  try {
    res = await fetchWithRetry(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModelId)}:streamGenerateContent?alt=sse`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, body: JSON.stringify(body), signal,
    }, { maxRetries: 1, defaultBackoffMs: 1000, idempotent: true, module: 'streamers', provider: 'gemini' });
  } catch (err) {
    const isAbort = err instanceof Error && (err.name === 'AbortError' || /operation was aborted/i.test(err.message));
    if (signal.aborted) throw abortFailure(signal, 'Gemini', cleanModelId);
    throw new ProviderCallError(
      isAbort ? `Gemini request timed out (120s) for "${cleanModelId}". Click Retry or try a faster Gemini Flash model.` : 'Gemini network error — check your connection and try again.',
      true, undefined, undefined, isAbort ? 'timeout' : 'transport_error',
    );
  }
  if (streamTrace) streamTrace.httpStatus = res.status;
  if (!res.ok || !res.body) {
    const detail = !res.ok ? await readApiErrorMessage(res) : null;
    throw classifyHttpError('Gemini', res.status, detail);
  }
  let totalLength = 0;
  let lastFinishReason: string | undefined;
  let usage: UsageMetadata | undefined;
  const nativeToolCalls: string[] = [];
  const nativeToolDiagnostics: NonNullable<StreamResult['nativeToolDiagnostics']> = [];
  let partCount = 0;
  try {
    await readSseLines(
      res.body,
      (data) => {
        if (streamTrace) {
          streamTrace.dataChunks += 1;
          streamTrace.sseBytes += data.length;
        }
        if (!data || data === '[DONE]') return;
        try {
          const json = JSON.parse(data) as {
            candidates?: { content?: { parts?: { text?: string; thought?: boolean; functionCall?: { name?: string; args?: unknown } }[] }; finishReason?: string }[];
            usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
          };
          const cand = json.candidates?.[0];
          if (cand?.finishReason) lastFinishReason = cand.finishReason;
          if (json.usageMetadata) {
            usage = {
              promptTokens: json.usageMetadata.promptTokenCount,
              completionTokens: json.usageMetadata.candidatesTokenCount,
              totalTokens: json.usageMetadata.totalTokenCount,
            };
          }
          const parts = cand?.content?.parts ?? [];
          partCount += parts.length;
          for (const p of parts) {
            if (p.functionCall) {
              const name = p.functionCall.name?.trim() || 'unnamed';
              nativeToolCalls.push(name);
              const args = p.functionCall.args && typeof p.functionCall.args === 'object' && !Array.isArray(p.functionCall.args)
                ? p.functionCall.args as Record<string, unknown> : {};
              const prior = nativeToolDiagnostics.find((call) => call.name === name);
              const argumentNames = Object.keys(args).map((key) => /api.?key|token|password|secret/i.test(key) ? '[redacted-key-name]' : key.slice(0, 48));
              const argumentTypes = Object.values(args).map((value) => Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value);
              if (prior) {
                prior.argumentNames = [...new Set([...prior.argumentNames, ...argumentNames])].slice(0, 16);
                prior.argumentTypes = [...new Set([...prior.argumentTypes, ...argumentTypes])].slice(0, 16);
              } else nativeToolDiagnostics.push({ name, argumentNames: argumentNames.slice(0, 16), argumentTypes: argumentTypes.slice(0, 16) });
            }
          }
          const hasThought = parts.some((p) => p.thought);
          if (hasThought && streamTrace) streamTrace.thoughtChunks += 1;
          if (hasThought || json.usageMetadata) onActivity?.();
          const text = parts.map((p) => (p.thought ? '' : (p.text ?? ''))).join('');
          if (text) { totalLength += text.length; onDelta(text); }
        } catch { /* Ignore malformed chunk */ }
      },
      (comment) => {
        if (streamTrace) {
          streamTrace.sseComments += 1;
          streamTrace.sseBytes += comment.length + 1;
        }
        onActivity?.();
      },
    );
    const normalized = normalizeGeminiFinishReason(lastFinishReason);
    const finishReason = normalized === 'unknown' ? 'interrupted' : normalized;
    const completionState = resolveCompletionState(finishReason);
    console.log(`[gemini] model=${cleanModelId} finishReason=${lastFinishReason ?? 'MISSING'} (${finishReason}/${completionState}) length=${totalLength}`);
    return {
      finishReason, completionState, rawFinishReason: lastFinishReason, usage,
      truncated: isTruncatedFinishReason(finishReason),
      ...(nativeToolCalls.length > 0 ? { nativeToolCallDetected: true, nativeToolCallNames: [...new Set(nativeToolCalls)].slice(0, 8), nativeToolDiagnostics, candidateIndex: 0, partCount } : {}),
    };
  } catch (err) {
    const isAbort = err instanceof Error && (err.name === 'AbortError' || /operation was aborted/i.test(err.message));
    if (signal.aborted) throw abortFailure(signal, 'Gemini', cleanModelId);
    throw new ProviderCallError(
      isAbort ? `Gemini stream timed out (120s) for "${cleanModelId}". Click Retry or switch model.` : 'Gemini stream interrupted.',
      true, undefined, undefined, isAbort ? 'timeout' : 'transport_error',
    );
  }
}

export async function streamOpenRouter(
  apiKey: string,
  modelId: string,
  messages: ChatMessage[],
  params: StreamParams,
  onDelta: (text: string) => void,
  signal: AbortSignal,
  onActivity?: () => void,
  streamTrace?: StreamTrace,
): Promise<StreamResult> {
  let res: Response;
  try {
    const requestBody: Record<string, unknown> = {
      model: modelId,
      messages: messages.map((m) =>
        m.images && m.images.length > 0
          ? {
              role: m.role,
              content: [
                { type: 'text', text: m.content },
                ...m.images.map((img) => ({
                  type: 'image_url',
                  image_url: { url: `data:${img.mimeType};base64,${img.data}` },
                })),
              ],
            }
          : { role: m.role, content: m.content },
      ),
      temperature: Number.isFinite(params.temperature) ? params.temperature : 0.7,
      max_tokens: Number.isFinite(params.maxTokens) && params.maxTokens > 0 ? Math.round(params.maxTokens) : 8192,
      stream: true,
    };
    const effortPlan = resolveProviderEffort('openrouter', modelId, params.effort);
    if (effortPlan.supported && effortPlan.effectiveEffort !== 'auto') requestBody.reasoning = { effort: effortPlan.effectiveEffort };
    console.log(`[openrouter] model=${modelId} effort=${effortPlan.effectiveEffort} supported=${effortPlan.supported} mode=${effortPlan.mode}`);
    res = await fetchWithRetry('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` }, body: JSON.stringify(requestBody), signal,
    }, { maxRetries: 1, defaultBackoffMs: 1500, idempotent: true, module: 'streamers', provider: 'openrouter' });
  } catch (err) {
    const isAbort = err instanceof Error && (err.name === 'AbortError' || /operation was aborted/i.test(err.message));
    if (signal.aborted) throw abortFailure(signal, 'OpenRouter', modelId);
    throw new ProviderCallError(
      isAbort ? `OpenRouter request timed out (120s) for "${modelId}". Click Retry or switch model.` : 'OpenRouter network error.',
      true, undefined, undefined, isAbort ? 'timeout' : 'transport_error',
    );
  }
  if (streamTrace) streamTrace.httpStatus = res.status;
  if (res.status === 402 && !res.body?.locked) {
    const detail = await readApiErrorMessage(res);
    const affordMatch = detail?.match(/can only afford\s+(\d+)/i);
    const afford = affordMatch ? Number(affordMatch[1]) : 0;
    const requestedMax = Number.isFinite(params.maxTokens) && params.maxTokens > 0 ? Math.round(params.maxTokens) : 8192;
    if (afford >= 256 && afford < requestedMax) {
      const reducedMax = Math.max(256, Math.floor(afford - 64));
      console.log(`[openrouter] 402 auto-lowering max_tokens ${requestedMax} -> ${reducedMax} for ${modelId}`);
      return streamOpenRouter(apiKey, modelId, messages, { ...params, maxTokens: reducedMax }, onDelta, signal, onActivity, streamTrace);
    }
    throw classifyHttpError('OpenRouter', res.status, detail);
  }
  if (!res.ok || !res.body) {
    const detail = !res.ok ? await readApiErrorMessage(res) : null;
    throw classifyHttpError('OpenRouter', res.status, detail);
  }
  let lastFinishReason: string | undefined;
  let resolvedModelId: string | undefined;
  let usage: UsageMetadata | undefined;
  const nativeToolCalls: string[] = [];
  try {
    await readSseLines(
      res.body,
      (data) => {
        if (streamTrace) {
          streamTrace.dataChunks += 1;
          streamTrace.sseBytes += data.length;
        }
        if (!data || data === '[DONE]') return;
        try {
          const json = JSON.parse(data) as {
            model?: string;
            choices?: {
              delta?: {
                content?: string;
                reasoning?: string;
                reasoning_content?: string;
                thinking?: string;
                thought?: string | boolean;
                tool_calls?: Array<{ function?: { name?: string } }>;
                function_call?: { name?: string };
              };
              finish_reason?: string | null;
            }[];
            usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
          };
          if (typeof json.model === 'string' && json.model.trim()) resolvedModelId = json.model.trim();
          const choice = json.choices?.[0];
          if (choice?.finish_reason) lastFinishReason = choice.finish_reason;
          if (json.usage) {
            usage = {
              promptTokens: json.usage.prompt_tokens,
              completionTokens: json.usage.completion_tokens,
              totalTokens: json.usage.total_tokens,
            };
          }
          if (choice?.delta?.tool_calls?.length) {
            for (const tc of choice.delta.tool_calls) nativeToolCalls.push(tc.function?.name?.trim() || 'unnamed');
          }
          if (choice?.delta?.function_call) nativeToolCalls.push(choice.delta.function_call.name?.trim() || 'unnamed');
          const hasThought = Boolean(
            choice?.delta?.reasoning ||
              choice?.delta?.reasoning_content ||
              choice?.delta?.thinking ||
              choice?.delta?.thought,
          );
          if (hasThought && streamTrace) streamTrace.thoughtChunks += 1;
          if (hasThought || json.usage) onActivity?.();
          const text = choice?.delta?.content;
          if (text) onDelta(text);
        } catch { /* Ignore malformed chunk */ }
      },
      (comment) => {
        if (streamTrace) {
          streamTrace.sseComments += 1;
          streamTrace.sseBytes += comment.length + 1;
        }
        onActivity?.();
      },
    );
    const normalized = normalizeOpenRouterFinishReason(lastFinishReason);
    const finishReason = normalized === 'unknown' ? 'interrupted' : normalized;
    const completionState = resolveCompletionState(finishReason);
    return {
      finishReason, completionState, rawFinishReason: lastFinishReason, usage,
      truncated: isTruncatedFinishReason(finishReason),
      ...(resolvedModelId ? { resolvedModelId } : {}),
      ...(nativeToolCalls.length > 0 ? { nativeToolCallDetected: true, nativeToolCallNames: nativeToolCalls } : {}),
    };
  } catch (err) {
    const isAbort = err instanceof Error && (err.name === 'AbortError' || /operation was aborted/i.test(err.message));
    if (signal.aborted) throw abortFailure(signal, 'OpenRouter', modelId);
    throw new ProviderCallError(
      isAbort ? `OpenRouter stream timed out (120s) for "${modelId}". Click Retry or switch model.` : 'OpenRouter stream interrupted.',
      true, undefined, undefined, isAbort ? 'timeout' : 'transport_error',
    );
  }
}

export async function streamAntigravity(
  modelId: string,
  messages: ChatMessage[],
  onDelta: (text: string) => void,
  signal: AbortSignal,
  requestedEffort?: ReasoningEffort,
): Promise<StreamResult> {
  if (process.env.NEXUS_RUNTIME_MODE?.trim().toLowerCase() === 'cloud') {
    throw new ProviderCallError('unavailable_in_cloud: AntiGravity CLI (agy) is disabled in cloud mode.', false, 503);
  }
  if (signal.aborted) {
    throw abortFailure(signal, 'Antigravity', modelId);
  }
  const effortPlan = resolveProviderEffort('antigravity', modelId, requestedEffort);
  console.log(`[antigravity] model=${modelId} effort=${effortPlan.effectiveEffort} supported=${effortPlan.supported} mode=${effortPlan.mode}`);
  const prompt = messages
    .map((m) => `${m.role === 'system' ? 'System' : m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`)
    .join('\n\n');

  const HARD_TIMEOUT_MS = 90_000;
  return new Promise<StreamResult>((resolve, reject) => {
    const { args, stdinPayload } = buildAntigravityInvocation(prompt, modelId);
    const child = spawn('agy', args, { stdio: ['pipe', 'pipe', 'pipe'], env: buildSanitizedProcessEnv() });
    child.stdin.on('error', () => { /* ignore EPIPE if agy exits early */ });
    child.stdin.end(stdinPayload, 'utf8');
    let stderr = '';
    let stdoutBuf = '';
    let streamError = '';
    let usage: StreamResult['usage'];
    const MAX_STDERR = 64 * 1024;
    let settled = false;

    const cleanup = () => {
      clearTimeout(timeoutId);
      signal.removeEventListener('abort', onAbort);
    };
    const timeoutId = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      killProcessTreeSafe(child);
      reject(new ProviderCallError('Antigravity CLI request timed out (90s).', true, 504, undefined, 'timeout'));
    }, HARD_TIMEOUT_MS);
    timeoutId.unref?.();

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      killProcessTreeSafe(child);
      const reasonText = String((signal as AbortSignal & { reason?: unknown }).reason ?? '');
      const isTimeout = /timeout|timed\s*out/i.test(reasonText);
      reject(new ProviderCallError(isTimeout ? 'Antigravity CLI request timed out.' : 'Antigravity CLI request cancelled.', isTimeout, undefined, undefined, isTimeout ? 'timeout' : 'cancelled'));
    };
    signal.addEventListener('abort', onAbort, { once: true });

    const handleLine = (line: string) => {
      const ev = parseAgyStreamJsonLine(line);
      if (ev?.textDelta) onDelta(ev.textDelta);
      if (ev?.error) streamError = ev.error;
      if (ev?.usage) usage = ev.usage;
    };

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      let nl = stdoutBuf.indexOf('\n');
      while (nl >= 0) {
        handleLine(stdoutBuf.slice(0, nl));
        stdoutBuf = stdoutBuf.slice(nl + 1);
        nl = stdoutBuf.indexOf('\n');
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_STDERR) stderr += chunk.toString('utf8');
    });
    child.on('error', () => {
      cleanup();
      if (!settled) {
        settled = true;
        reject(new ProviderCallError('Official agy CLI could not be started.', true));
      }
    });
    child.on('close', (code) => {
      cleanup();
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      if (settled) return;
      settled = true;
      const finishReason = normalizeAntigravityExit(code, false);
      if (code === 0 && !streamError) {
        resolve({ finishReason, rawFinishReason: 'exit_0', truncated: false, ...(usage ? { usage } : {}) });
        return;
      }
      const msg = streamError || stderr.trim() || `agy exited with code ${code}.`;
      const inferredStatus = classifyAgyErrorStatus(`${streamError}\n${stderr}`);
      reject(new ProviderCallError(msg, true, inferredStatus));
    });
  });
}
