import fs from 'node:fs';
import path from 'node:path';
import type { UsageMetadata } from '../../shared/providers/completion.ts';
import type { ChatMessage } from '../../shared/providers/streamers.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import {
  canShortCircuitSpokenReply,
  executeLiveGroqTool,
  formatFastToolReply,
  LIVE_GROQ_TOOLS,
  selectLiveToolsForUtterance,
} from './groqLiveTools.ts';
import type { LiveSessionManager } from './liveSessionManager.ts';

export { LIVE_GROQ_TOOLS };

function readGroqApiKey(): string | null {
  const fromEnv = process.env.GROQ_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (!fs.existsSync(envPath)) return null;
    for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      if (line.slice(0, eq).trim() === 'GROQ_API_KEY') {
        const val = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
        if (val) return val;
      }
    }
  } catch { /* Ignore .env read errors */ }
  return null;
}

const GROQ_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'] as const;
const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const TTFT_TIMEOUT_MS = 6000;
const MODEL_COOLDOWN_MS = 60_000;
const AUTH_COOLDOWN_MS = 10 * 60 * 1000;
const MAX_TOOL_ITERATIONS = 5;

const modelCooldownUntil = new Map<string, number>();
let groqAuthCooldownUntil = 0;

export function clearGroqCooldowns(): void {
  modelCooldownUntil.clear();
  groqAuthCooldownUntil = 0;
}

export function isGroqAuthOnCooldown(): boolean {
  return Date.now() < groqAuthCooldownUntil;
}

export type GroqLiveResult =
  | { ok: true; provider: 'groq'; modelId: string; text: string; usage?: UsageMetadata }
  | { ok: false; fallbackToRouter: true; error?: string };

export interface GroqToolExecutionLog {
  name: string;
  ok: boolean;
  durationMs: number;
  summary: string;
  data?: unknown;
}

export interface GroqLiveBrainInput {
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  sessionManager?: LiveSessionManager;
  onDelta?: (text: string) => void;
  onToolExecuted?: (info: GroqToolExecutionLog) => void;
  onDelegateVisualTask?: (instruction: string) => { ok: boolean; summary: string };
}

type AccumulatedToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };

function sanitizeSpokenResult(text: string, lastToolSummary: string): string {
  const stripped = text.replace(/<[｜|]DSML[｜|][\s\S]*$/i, '').replace(/<tool_call[\s\S]*$/i, '').trim();
  const looksLikeDom = /^(?:button|a|h[1-3]|div|mat-card):/m.test(stripped) || /Widoczne elementy:/i.test(stripped);
  if (!stripped || looksLikeDom) {
    const firstLine = lastToolSummary.replace(/\nWidoczne elementy:[\s\S]*$/i, '').split('\n')[0]?.trim();
    return firstLine || 'Gotowe.';
  }
  return stripped;
}

export async function runGroqLiveTurn(input: GroqLiveBrainInput): Promise<GroqLiveResult> {
  if (isGroqAuthOnCooldown()) {
    return { ok: false, fallbackToRouter: true, error: 'Groq auth cooldown active (401/403).' };
  }
  const apiKey = readGroqApiKey();
  if (!apiKey) {
    console.warn('[nexus-live] groq_skipped', JSON.stringify({ reason: 'missing_api_key' }));
    return { ok: false, fallbackToRouter: true, error: 'GROQ_API_KEY not configured' };
  }

  const lastUserText = [...input.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  let lastError = 'All Groq models are unavailable or on cooldown.';
  const conversation: Array<Record<string, unknown>> = input.messages.map((m) => ({ role: m.role, content: m.content }));
  let executedAnyTool = false;
  let lastToolName = '';
  let lastToolSummary = '';
  let lastToolData: unknown;
  let usage: UsageMetadata | undefined;

  for (const modelId of GROQ_MODELS) {
    if (input.signal?.aborted) return { ok: false, fallbackToRouter: true, error: 'aborted' };
    if (Date.now() < (modelCooldownUntil.get(modelId) ?? 0)) continue;

    const ac = new AbortController();
    const onExternalAbort = () => ac.abort();
    input.signal?.addEventListener('abort', onExternalAbort, { once: true });
    const attemptStarted = Date.now();
    console.info('[nexus-live] groq_attempt', JSON.stringify({ model: modelId }));
    let ttftTimer: ReturnType<typeof setTimeout> | null = null;

    try {
      for (let step = 0; step < MAX_TOOL_ITERATIONS; step++) {
        if (input.signal?.aborted) return { ok: false, fallbackToRouter: true, error: 'aborted' };
        let gotFirstToken = false;
        ttftTimer = setTimeout(() => { if (!gotFirstToken) ac.abort(); }, TTFT_TIMEOUT_MS);

        const res = await fetch(GROQ_ENDPOINT, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: modelId,
            messages: conversation,
            tools: selectLiveToolsForUtterance(lastUserText),
            tool_choice: 'auto',
            temperature: input.temperature ?? 0.3,
            max_tokens: modelId.startsWith('qwen/') ? Math.max(1024, input.maxTokens ?? 1024) : (input.maxTokens ?? 1024),
            ...(modelId.startsWith('openai/gpt-oss-') ? { reasoning_effort: 'low' } : {}),
            ...(modelId.startsWith('qwen/') ? { reasoning_effort: 'none' } : {}),
            stream: true,
            stream_options: { include_usage: true },
          }),
          signal: ac.signal,
        });

        if (!res.ok || !res.body) {
          if (res.status === 401 || res.status === 403) {
            groqAuthCooldownUntil = Date.now() + AUTH_COOLDOWN_MS;
            for (const m of GROQ_MODELS) modelCooldownUntil.set(m, groqAuthCooldownUntil);
            lastError = `Groq ${modelId} returned HTTP ${res.status} (auth cooldown 10m)`;
            console.warn('[nexus-live] groq_auth_cooldown', JSON.stringify({ model: modelId, status: res.status, cooldownMs: AUTH_COOLDOWN_MS }));
            return { ok: false, fallbackToRouter: true, error: lastError };
          }
          if (res.status === 429 || res.status === 400 || res.status === 404) {
            modelCooldownUntil.set(modelId, Date.now() + MODEL_COOLDOWN_MS);
          }
          lastError = `Groq ${modelId} returned HTTP ${res.status}`;
          console.warn('[nexus-live] groq_failed', JSON.stringify({ model: modelId, status: res.status, error: lastError }));
          break;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let accumulated = '';
        const toolCallsByIndex = new Map<number, AccumulatedToolCall>();

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const parsed = JSON.parse(payload) as {
                choices?: Array<{ delta?: { content?: string; tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }> } }>;
                usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
              };
              if (parsed.usage) {
                usage = { promptTokens: parsed.usage.prompt_tokens, completionTokens: parsed.usage.completion_tokens, totalTokens: parsed.usage.total_tokens };
              }
              const deltaObj = parsed.choices?.[0]?.delta;
              if (deltaObj?.content) {
                if (!gotFirstToken) { gotFirstToken = true; if (ttftTimer) clearTimeout(ttftTimer); }
                accumulated += deltaObj.content;
                input.onDelta?.(deltaObj.content);
              }
              if (deltaObj?.tool_calls?.length) {
                if (!gotFirstToken) { gotFirstToken = true; if (ttftTimer) clearTimeout(ttftTimer); }
                for (const tc of deltaObj.tool_calls) {
                  const idx = tc.index ?? 0;
                  const ex = toolCallsByIndex.get(idx) ?? { id: tc.id ?? `call_${step}_${idx}`, type: 'function' as const, function: { name: '', arguments: '' } };
                  if (tc.id) ex.id = tc.id;
                  if (tc.function?.name) ex.function.name += tc.function.name;
                  if (tc.function?.arguments) ex.function.arguments += tc.function.arguments;
                  toolCallsByIndex.set(idx, ex);
                }
              }
            } catch { /* Skip malformed SSE chunk */ }
          }
        }
        if (ttftTimer) { clearTimeout(ttftTimer); ttftTimer = null; }

        const toolCalls = Array.from(toolCallsByIndex.entries()).sort(([a], [b]) => a - b).map(([, tc]) => tc);
        if (toolCalls.length > 0) {
          executedAnyTool = true;
          conversation.push({ role: 'assistant', content: accumulated || null, tool_calls: toolCalls });
          const stepNames: string[] = [];
          const stepSummaries: string[] = [];
          let stepAllOk = true;

          for (const tc of toolCalls) {
            let parsedArgs: Record<string, unknown> = {};
            try { parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {}; } catch { parsedArgs = {}; }
            const t0 = Date.now();
            const toolResult = killSwitch.isStopped()
              ? { ok: false, summary: 'Emergency Stop aktywny — zablokowano akcję na komputerze.' }
              : await executeLiveGroqTool(tc.function.name, parsedArgs, input);
            const durationMs = Date.now() - t0;
            stepNames.push(tc.function.name);
            stepSummaries.push(formatFastToolReply(tc.function.name, toolResult.summary, toolResult.data));
            if (!toolResult.ok) stepAllOk = false;
            lastToolName = tc.function.name;
            lastToolSummary = toolResult.summary;
            lastToolData = toolResult.data;

            const logInfo: GroqToolExecutionLog = {
              name: tc.function.name, ok: toolResult.ok, durationMs, summary: toolResult.summary,
              ...(toolResult.data !== undefined ? { data: toolResult.data } : {}),
            };
            const logSummary = logInfo.name === 'browser_read_page'
              ? `Znaleziono elementów: ${logInfo.summary === '(pusta strona)' ? 0 : logInfo.summary.split('\n').filter(Boolean).length}`
              : logInfo.summary.replace(/\nWidoczne elementy:[\s\S]*$/i, '').trim();
            console.info('[nexus-live] tool_executed', JSON.stringify({ name: logInfo.name, ok: logInfo.ok, durationMs, summary: logSummary }));
            input.onToolExecuted?.(logInfo);
            conversation.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(toolResult) });
          }

          // Oszczędność 50% TPM/RPM: dla prostych deterministycznych akcji nie robimy zbędnego 2. calla do Groq!
          if (canShortCircuitSpokenReply(stepNames, stepAllOk, lastUserText, step)) {
            const fastText = stepSummaries.length === 1 ? stepSummaries[0] : stepSummaries.join(' ');
            console.info('[nexus-live] groq_completed', JSON.stringify({ model: modelId, durationMs: Date.now() - attemptStarted, chars: fastText.length, fastPath: true }));
            return { ok: true, provider: 'groq', modelId, text: fastText, usage };
          }
          continue;
        }

        if (accumulated.trim().length > 0) {
          const safeText = sanitizeSpokenResult(accumulated, lastToolSummary);
          console.info('[nexus-live] groq_completed', JSON.stringify({ model: modelId, durationMs: Date.now() - attemptStarted, chars: safeText.length }));
          return { ok: true, provider: 'groq', modelId, text: safeText, usage };
        }
        if (executedAnyTool) {
          const fallbackText = formatFastToolReply(lastToolName, lastToolSummary, lastToolData);
          console.info('[nexus-live] groq_completed', JSON.stringify({ model: modelId, durationMs: Date.now() - attemptStarted, chars: fallbackText.length }));
          return { ok: true, provider: 'groq', modelId, text: fallbackText, usage };
        }
        lastError = `Groq ${modelId} returned empty text`;
        break;
      }
    } catch (err) {
      if (input.signal?.aborted) return { ok: false, fallbackToRouter: true, error: 'aborted' };
      modelCooldownUntil.set(modelId, Date.now() + MODEL_COOLDOWN_MS);
      lastError = err instanceof Error ? err.message : String(err);
      console.warn('[nexus-live] groq_failed', JSON.stringify({ model: modelId, status: 0, error: lastError }));
    } finally {
      if (ttftTimer) clearTimeout(ttftTimer);
      input.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  if (executedAnyTool) {
    return { ok: true, provider: 'groq', modelId: 'groq-tool-fallback', text: formatFastToolReply(lastToolName, lastToolSummary, lastToolData), usage };
  }
  return { ok: false, fallbackToRouter: true, error: lastError };
}
