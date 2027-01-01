import type { ProviderId } from '../../shared/contracts/types.ts';
import type { UsageMetadata } from '../../shared/providers/completion.ts';
import { DEFAULT_ACTIVE_GEMINI_MODEL } from '../../shared/providers/deprecatedModels.ts';
import type { ChatMessage } from '../../shared/providers/streamers.ts';
import { isKeyModelOnCooldown } from '../../shared/security/keyRotation.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { getUsableKeys, markKeyCooldown } from '../../shared/security/secrets.ts';
import { isGroqAuthOnCooldown, runGroqLiveTurn, type GroqToolExecutionLog } from './groqLiveBrain.ts';
import { canShortCircuitSpokenReply, executeLiveGroqTool, selectLiveToolsForUtterance } from './groqLiveTools.ts';
import { isLiveModelInCooldown, markLiveModelCooldown } from './liveBrainCooldown.ts';
import type { LiveSessionManager } from './liveSessionManager.ts';

import {
  convertMessagesToGeminiContents,
  formatExecuteOnlyReply,
  injectOfflineContext,
  toGeminiFunctionDeclarations,
  type GeminiFunctionDeclaration,
  type OpenAiToolDef,
} from './liveToolSchema.ts';
export {
  convertMessagesToGeminiContents,
  toGeminiFunctionDeclarations,
  type GeminiFunctionDeclaration,
  type OpenAiToolDef,
};

const GEMINI_MODELS = Array.from(new Set([DEFAULT_ACTIVE_GEMINI_MODEL, 'gemini-4-hydrogen']));
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_TOOL_MODELS = ['openrouter/free'] as const;
const MAX_TOOL_ITERATIONS = 5;
const REQUEST_TIMEOUT_MS = 7_500;
const RATE_LIMIT_COOLDOWN_MS = 60_000;
const AUTH_COOLDOWN_MS = 10 * 60 * 1000;
const EXPLAIN_QUESTION_RE = /\b(dlaczego|czemu|jak|wyja[śs]nij|opisz|co\s+to|co\s+widzisz|co\s+jest|ile|kiedy|gdzie|kto|\?)\b/i;

export interface LiveToolBrainInput {
  messages: ChatMessage[]; temperature?: number; maxTokens?: number; signal?: AbortSignal;
  sessionManager?: LiveSessionManager; offlineErrorContext?: string;
  onDelta?: (text: string) => void; onToolStart?: (toolName: string) => void; onToolExecuted?: (info: GroqToolExecutionLog) => void;
  onDelegateVisualTask?: (instruction: string) => { ok: boolean; summary: string };
}
export type LiveToolBrainResult = { ok: true; provider: ProviderId; modelId: string; text: string; usage?: UsageMetadata } | { ok: false; error?: string };

async function execGuardedTool(name: string, args: Record<string, unknown>, input: LiveToolBrainInput) {
  const t0 = Date.now();
  input.onToolStart?.(name);
  const res = killSwitch.isStopped()
    ? { ok: false, summary: 'Błąd: aktywny Emergency Stop blokuje operację.' }
    : await executeLiveGroqTool(name, args, input);
  const durationMs = Date.now() - t0;
  const logSummary = name === 'browser_read_page'
    ? `Znaleziono elementów: ${res.summary === '(pusta strona)' ? 0 : res.summary.split('\n').filter(Boolean).length}`
    : res.summary.replace(/\nWidoczne elementy:[\s\S]*$/i, '').trim();
  console.info('[nexus-live] tool_executed', JSON.stringify({ name, ok: res.ok, durationMs, summary: logSummary }));
  input.onToolExecuted?.({ name, ok: res.ok, durationMs, summary: res.summary, ...(res.data !== undefined ? { data: res.data } : {}) });
  return res;
}

function buildAbortSignal(external?: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), REQUEST_TIMEOUT_MS);
  const onAbort = () => ac.abort();
  external?.addEventListener('abort', onAbort, { once: true });
  return { signal: ac.signal, cleanup: () => { clearTimeout(timer); external?.removeEventListener('abort', onAbort); } };
}

function getSafeKeys(provider: ProviderId): Array<{ id: string; value: string }> {
  try { return getUsableKeys(provider).map((k) => ({ id: k.id, value: k.value })); } catch { return []; }
}

async function runGeminiToolTurn(input: LiveToolBrainInput, messages: ChatMessage[], lastUserText: string): Promise<LiveToolBrainResult> {
  const isQuestion = EXPLAIN_QUESTION_RE.test(lastUserText);
  const functionDeclarations = toGeminiFunctionDeclarations(selectLiveToolsForUtterance(lastUserText));
  const { systemInstruction, contents } = convertMessagesToGeminiContents(messages);

  for (const modelId of GEMINI_MODELS) {
    if (isLiveModelInCooldown('gemini', modelId)) continue;
    const keys = getSafeKeys('gemini').filter((k) => !isKeyModelOnCooldown('gemini', k.id, modelId));
    if (keys.length === 0) continue;

    for (let ki = 0; ki < keys.length; ki++) {
      const key = keys[ki];
      const hasMoreKeys = ki < keys.length - 1;
      const conv = contents.map((c) => ({ role: c.role, parts: [...c.parts] }));
      let usage: UsageMetadata | undefined;
      let lastToolOk = false, lastToolSummary = '', executedAny = false;

      for (let step = 0; step < MAX_TOOL_ITERATIONS; step++) {
        if (input.signal?.aborted) return { ok: false, error: 'aborted' };
        const { signal, cleanup } = buildAbortSignal(input.signal);
        let res: Response;
        try {
          res = await fetch(`${GEMINI_BASE}/${modelId}:generateContent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key.value },
            body: JSON.stringify({
              ...(systemInstruction ? { systemInstruction } : {}),
              contents: conv,
              tools: [{ functionDeclarations }],
              generationConfig: {
                temperature: input.temperature ?? 0.2,
                maxOutputTokens: input.maxTokens ?? 1024,
                thinkingConfig: { thinkingLevel: 'MINIMAL' },
              },
            }),
            signal,
          });
        } catch (err) {
          cleanup();
          markLiveModelCooldown('gemini', modelId, RATE_LIMIT_COOLDOWN_MS);
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
        cleanup();

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          console.warn('[nexus-live] gemini_tool_error', JSON.stringify({ model: modelId, status: res.status, body: errText.slice(0, 200) }));
          const isAuth = res.status === 401 || res.status === 403;
          const cd = isAuth ? AUTH_COOLDOWN_MS : RATE_LIMIT_COOLDOWN_MS;
          if (isAuth || res.status === 429) {
            markKeyCooldown('gemini', key.id, cd / 1000, `HTTP ${res.status}`);
            if (!hasMoreKeys) markLiveModelCooldown('gemini', modelId, cd);
            continue;
          }
          markLiveModelCooldown('gemini', modelId, cd);
          break;
        }

        const json = (await res.json()) as {
          candidates?: Array<{ content?: { role?: string; parts?: Array<Record<string, unknown>> } }>;
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
        };
        if (json.usageMetadata) {
          usage = { promptTokens: json.usageMetadata.promptTokenCount, completionTokens: json.usageMetadata.candidatesTokenCount, totalTokens: json.usageMetadata.totalTokenCount };
        }
        const parts = json.candidates?.[0]?.content?.parts ?? [];
        const calls = parts.filter((p) => p.functionCall && typeof (p.functionCall as { name?: unknown }).name === 'string')
          .map((p) => p.functionCall as { name: string; args?: Record<string, unknown> });

        if (calls.length > 0) {
          executedAny = true;
          conv.push({ role: 'model', parts });
          const fnResponses: Array<Record<string, unknown>> = [];
          const stepNames: string[] = [];
          let stepAllOk = true;
          for (const call of calls) {
            const toolRes = await execGuardedTool(call.name, call.args ?? {}, input);
            stepNames.push(call.name);
            if (!toolRes.ok) stepAllOk = false;
            lastToolOk = toolRes.ok; lastToolSummary = toolRes.summary;
            fnResponses.push({ functionResponse: { name: call.name, response: toolRes } });
          }
          conv.push({ role: 'user', parts: fnResponses });
          if (canShortCircuitSpokenReply(stepNames, stepAllOk, lastUserText, step) && !isQuestion) {
            const fastText = formatExecuteOnlyReply(stepAllOk, lastToolSummary);
            input.onDelta?.(fastText);
            return { ok: true, provider: 'gemini', modelId, text: fastText, usage };
          }
          continue;
        }

        const text = parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('').trim();
        const outText = (executedAny && !isQuestion)
          ? formatExecuteOnlyReply(lastToolOk, lastToolSummary)
          : (text || (executedAny ? formatExecuteOnlyReply(lastToolOk, lastToolSummary) : ''));
        if (outText) {
          input.onDelta?.(outText);
          return { ok: true, provider: 'gemini', modelId, text: outText, usage };
        }
        return { ok: false, error: 'Gemini returned empty content' };
      }
      if (executedAny) {
        const fb = formatExecuteOnlyReply(lastToolOk, lastToolSummary);
        input.onDelta?.(fb);
        return { ok: true, provider: 'gemini', modelId, text: fb, usage };
      }
    }
  }
  return { ok: false, error: 'All Gemini keys unavailable' };
}

async function runOpenRouterToolTurn(input: LiveToolBrainInput, messages: ChatMessage[], lastUserText: string): Promise<LiveToolBrainResult> {
  const isQuestion = EXPLAIN_QUESTION_RE.test(lastUserText);
  const keys = getSafeKeys('openrouter');
  if (keys.length === 0) return { ok: false, error: 'No usable OpenRouter API key' };
  const tools = selectLiveToolsForUtterance(lastUserText);

  for (const modelId of OPENROUTER_TOOL_MODELS) {
    if (input.signal?.aborted) return { ok: false, error: 'aborted' };
    if (isLiveModelInCooldown('openrouter', modelId)) continue;
    const conv: Array<Record<string, unknown>> = messages.map((m) => ({ role: m.role, content: m.content }));
    let lastToolOk = false, lastToolSummary = '', executedAny = false;
    let usage: UsageMetadata | undefined;

    for (let step = 0; step < MAX_TOOL_ITERATIONS; step++) {
      if (input.signal?.aborted) return { ok: false, error: 'aborted' };
      const { signal, cleanup } = buildAbortSignal(input.signal);
      let res: Response;
      try {
        res = await fetch(OPENROUTER_ENDPOINT, {
          method: 'POST',
          headers: { Authorization: `Bearer ${keys[0].value}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: modelId, messages: conv, tools, tool_choice: 'auto', temperature: input.temperature ?? 0.2, max_tokens: input.maxTokens ?? 1024 }),
          signal,
        });
      } catch {
        cleanup();
        markLiveModelCooldown('openrouter', modelId, RATE_LIMIT_COOLDOWN_MS);
        break;
      }
      cleanup();
      if (!res.ok) {
        const isAuth = res.status === 401 || res.status === 403;
        markLiveModelCooldown('openrouter', modelId, isAuth ? AUTH_COOLDOWN_MS : RATE_LIMIT_COOLDOWN_MS);
        if (isAuth) return { ok: false, error: `OpenRouter HTTP ${res.status}` };
        break;
      }

      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | null; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      if (json.usage) usage = { promptTokens: json.usage.prompt_tokens, completionTokens: json.usage.completion_tokens, totalTokens: json.usage.total_tokens };
      const msg = json.choices?.[0]?.message;
      const calls = msg?.tool_calls ?? [];

      if (calls.length > 0) {
        executedAny = true;
        conv.push({ role: 'assistant', content: msg?.content ?? null, tool_calls: calls });
        const stepNames: string[] = [];
        let stepAllOk = true;
        for (let i = 0; i < calls.length; i++) {
          const tc = calls[i];
          const fnName = tc.function?.name ?? '';
          if (!fnName) continue;
          let parsedArgs: Record<string, unknown> = {};
          try { parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {}; } catch { parsedArgs = {}; }
          const toolRes = await execGuardedTool(fnName, parsedArgs, input);
          stepNames.push(fnName);
          if (!toolRes.ok) stepAllOk = false;
          lastToolOk = toolRes.ok; lastToolSummary = toolRes.summary;
          conv.push({ role: 'tool', tool_call_id: tc.id ?? `call_${step}_${i}`, content: JSON.stringify(toolRes) });
        }
        if (canShortCircuitSpokenReply(stepNames, stepAllOk, lastUserText, step) && !isQuestion) {
          const fastText = formatExecuteOnlyReply(stepAllOk, lastToolSummary);
          input.onDelta?.(fastText);
          return { ok: true, provider: 'openrouter', modelId, text: fastText, usage };
        }
        continue;
      }

      const outText = (executedAny && !isQuestion)
        ? formatExecuteOnlyReply(lastToolOk, lastToolSummary)
        : ((msg?.content ?? '').trim() || (executedAny ? formatExecuteOnlyReply(lastToolOk, lastToolSummary) : ''));
      if (outText) {
        input.onDelta?.(outText);
        return { ok: true, provider: 'openrouter', modelId, text: outText, usage };
      }
      break;
    }
  }
  return { ok: false, error: 'All OpenRouter tool models unavailable' };
}

export async function runLiveToolBrain(input: LiveToolBrainInput): Promise<LiveToolBrainResult> {
  const enriched = injectOfflineContext(input.messages, input.offlineErrorContext);
  const lastUserText = [...enriched].reverse().find((m) => m.role === 'user')?.content ?? '';
  const geminiRes = await runGeminiToolTurn(input, enriched, lastUserText);
  if (geminiRes.ok || input.signal?.aborted) return geminiRes;

  if (!isGroqAuthOnCooldown() && getSafeKeys('groq').length > 0) {
    const groqRes = await runGroqLiveTurn({ ...input, messages: enriched });
    if (groqRes.ok || input.signal?.aborted) {
      return groqRes.ok
        ? { ok: true, provider: 'groq', modelId: groqRes.modelId, text: groqRes.text, usage: groqRes.usage }
        : { ok: false, error: groqRes.error };
    }
  }

  return runOpenRouterToolTurn(input, enriched, lastUserText);
}
