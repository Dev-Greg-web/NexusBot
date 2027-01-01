import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_ACTIVE_GEMINI_MODEL } from '../../shared/providers/deprecatedModels.ts';
import { isKeyModelOnCooldown } from '../../shared/security/keyRotation.ts';
import { getSecret, getUsableKeys, markKeyCooldown } from '../../shared/security/secrets.ts';

const OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_VISION_MODELS = ['openrouter/free'] as const;
const VISION_TIMEOUT_MS = 15_000;
const OLLAMA_CACHE_TTL_MS = 5 * 60 * 1000;
const RATE_LIMIT_COOLDOWN_MS = 5 * 60 * 1000;

let ollamaCache: { expiresAt: number; models: string[] } | null = null;
const openRouterCooldownUntil = new Map<string, number>();

export function resetVisionProviderCaches(): void {
  ollamaCache = null;
  openRouterCooldownUntil.clear();
}

function readEnvFallback(name: string): string | null {
  const fromEnv = process.env[name]?.trim();
  if (fromEnv) return fromEnv;
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (!fs.existsSync(envPath)) return null;
    for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      if (line.slice(0, eq).trim() === name) {
        const val = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
        if (val) return val;
      }
    }
  } catch {
    // Ignore .env read errors
  }
  return null;
}

function getGeminiVisionKeys(modelId: string): Array<{ id: string | null; value: string }> {
  try {
    const keys = getUsableKeys('gemini')
      .filter((k) => !isKeyModelOnCooldown('gemini', k.id, modelId))
      .map((k) => ({ id: k.id as string | null, value: k.value }));
    if (keys.length > 0) return keys;
  } catch {
    // Vault unavailable — fall back to env
  }
  try {
    const secret = getSecret('gemini');
    if (secret) return [{ id: null, value: secret }];
  } catch {
    // Vault unavailable
  }
  const envKey = readEnvFallback('GEMINI_API_KEY');
  return envKey ? [{ id: null, value: envKey }] : [];
}

async function callGeminiVision(
  prompt: string,
  base64: string,
): Promise<{ model: string; text: string } | null> {
  const modelId = DEFAULT_ACTIVE_GEMINI_MODEL;
  const keys = getGeminiVisionKeys(modelId);
  if (keys.length === 0) {
    console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'gemini', model: modelId, reason: 'missing_key' }));
    return null;
  }

  for (const key of keys) {
    console.info('[nexus-live] free_vision_attempt', JSON.stringify({ provider: 'gemini', model: modelId }));
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), VISION_TIMEOUT_MS);
      const res = await fetch(`${GEMINI_BASE_URL}/${modelId}:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key.value,
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                { inlineData: { mimeType: 'image/jpeg', data: base64 } },
              ],
            },
          ],
          generationConfig: {
            maxOutputTokens: 300,
            temperature: 0.1,
            thinkingConfig: { thinkingLevel: 'MINIMAL' },
          },
        }),
        signal: ac.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        if ((res.status === 401 || res.status === 403 || res.status === 429) && key.id) {
          markKeyCooldown('gemini', key.id, RATE_LIMIT_COOLDOWN_MS / 1000, `vision HTTP ${res.status}`);
        }
        console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'gemini', model: modelId, status: res.status }));
        continue;
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (data.candidates?.[0]?.content?.parts ?? [])
        .map((p) => (typeof p.text === 'string' ? p.text : ''))
        .join('')
        .trim();
      if (text) return { model: modelId, text };
      console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'gemini', model: modelId, reason: 'empty_response' }));
    } catch (err) {
      console.warn('[nexus-live] free_vision_failed', JSON.stringify({
        provider: 'gemini',
        model: modelId,
        reason: err instanceof Error ? err.message : String(err),
      }));
    }
  }
  return null;
}

export async function findOllamaVisionModels(): Promise<string[]> {
  if (ollamaCache && Date.now() < ollamaCache.expiresAt) {
    return ollamaCache.models;
  }
  let models: string[] = [];
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 1200);
    const res = await fetch(`${OLLAMA_BASE_URL}/api/tags`, { signal: ac.signal });
    clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as { models?: Array<{ name?: string }> };
      const names = (data.models ?? []).map((m) => String(m.name ?? '')).filter(Boolean);
      const priority = ['qwen3-vl:4b-instruct', 'qwen3-vl:4b', 'qwen3-vl:2b-instruct', 'qwen3-vl:2b'];
      for (const p of priority) {
        if (names.includes(p) && !models.includes(p)) models.push(p);
      }
      for (const n of names) {
        if (/(?:-vl|vision)/i.test(n) && !models.includes(n)) models.push(n);
      }
    }
  } catch {
    models = [];
  }
  ollamaCache = { expiresAt: Date.now() + OLLAMA_CACHE_TTL_MS, models };
  return models;
}

async function callOllamaVision(
  model: string,
  prompt: string,
  base64: string,
): Promise<{ text: string | null; error?: string }> {
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), VISION_TIMEOUT_MS);
    const res = await fetch(`${OLLAMA_BASE_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt,
        images: [base64],
        stream: false,
        think: false,
        options: { num_ctx: 2048, temperature: 0.1 },
      }),
      signal: ac.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { text: null, error: `HTTP ${res.status}` };
    const data = (await res.json()) as { response?: string; error?: string };
    if (data.error) return { text: null, error: data.error };
    const text = data.response?.trim() || null;
    return text ? { text } : { text: null, error: 'empty_response' };
  } catch (err) {
    return { text: null, error: err instanceof Error ? err.message : String(err) };
  }
}

function readOpenRouterKey(): string | null {
  try {
    const fromVault = getSecret('openrouter');
    if (fromVault) return fromVault;
  } catch {
    // Vault unavailable
  }
  return readEnvFallback('OPENROUTER_API_KEY');
}

async function callOpenRouterVision(
  prompt: string,
  base64: string,
): Promise<{ model: string; text: string } | null> {
  const apiKey = readOpenRouterKey();
  if (!apiKey) {
    console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'openrouter', reason: 'missing_key' }));
    return null;
  }
  for (const model of OPENROUTER_VISION_MODELS) {
    if (Date.now() < (openRouterCooldownUntil.get(model) ?? 0)) continue;
    console.info('[nexus-live] free_vision_attempt', JSON.stringify({ provider: 'openrouter', model }));
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), VISION_TIMEOUT_MS);
      const res = await fetch(OPENROUTER_CHAT_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } },
              ],
            },
          ],
          max_tokens: 300,
          temperature: 0.2,
        }),
        signal: ac.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        if (res.status === 429 || res.status === 401 || res.status === 403) {
          openRouterCooldownUntil.set(model, Date.now() + RATE_LIMIT_COOLDOWN_MS);
        }
        console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'openrouter', model, status: res.status }));
        continue;
      }
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const text = data.choices?.[0]?.message?.content?.trim();
      if (text) return { model, text };
      console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'openrouter', model, reason: 'empty_response' }));
    } catch (err) {
      console.warn('[nexus-live] free_vision_failed', JSON.stringify({
        provider: 'openrouter',
        model,
        reason: err instanceof Error ? err.message : String(err),
      }));
    }
  }
  return null;
}

export async function runVisionProviders(
  prompt: string,
  base64: string,
  mode: 'screen' | 'cursor' = 'screen',
): Promise<{ provider: string; text: string } | null> {
  const geminiRes = await callGeminiVision(prompt, base64);
  if (geminiRes) return { provider: `gemini/${geminiRes.model}`, text: geminiRes.text };

  const ollamaModels = await findOllamaVisionModels();
  for (const ollamaModel of ollamaModels) {
    console.info('[nexus-live] free_vision_attempt', JSON.stringify({ provider: 'ollama', model: ollamaModel, mode }));
    const { text, error } = await callOllamaVision(ollamaModel, prompt, base64);
    if (text) return { provider: `ollama/${ollamaModel}`, text };
    console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'ollama', model: ollamaModel, error: error ?? 'empty_response' }));
  }

  const orRes = await callOpenRouterVision(prompt, base64);
  if (orRes) return { provider: `openrouter/${orRes.model}`, text: orRes.text };

  return null;
}
