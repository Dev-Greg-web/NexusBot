import type { ProviderId } from '../../shared/contracts/types.ts';
import type { ReasoningEffort } from '../../shared/providers/effortMapping.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { routeChatStream, type ModelRef } from '../router/router.ts';
import {
  buildMotionCompileFixPrompt,
  buildMotionScenePrompt,
  buildMotionVisionAuditPrompt,
  buildMotionVisionFixPrompt,
} from './motionDesignPrompt.ts';
import {
  DEFAULT_MOTION_EFFORT,
  DEFAULT_MOTION_MODEL,
  DEFAULT_MOTION_PROVIDER,
  VALID_SFX_TYPES,
  type MotionGenerateRequest,
  type MotionPreviewFrame,
  type MotionScenePayload,
  type MotionSfxCue,
  type MotionSfxType,
  type MotionVisionAuditResult,
} from './motionTypes.ts';

const VALID_PROVIDERS = new Set<ProviderId>(['gemini', 'groq', 'openrouter', 'antigravity', 'ollama']);
const DISALLOWED_IMPORT_RE = /import\s+(?:type\s+)?[\s\S]*?\s+from\s+['"]([^'"]+)['"]/g;
const DISALLOWED_API_RE = /\b(require\s*\(|process\.env|child_process|fs\.readFile|https?:\/\/)/i;

export function buildMotionModelChain(
  preferredProvider?: string,
  preferredModelId?: string,
): { primary: ModelRef; fallbacks: ModelRef[] } {
  const candidates: ModelRef[] = [];
  const pushUnique = (provider: ProviderId, modelId: string) => {
    const id = modelId.trim();
    if (!id) return;
    if (!candidates.some((c) => c.provider === provider && c.modelId === id)) {
      candidates.push({ provider, modelId: id });
    }
  };
  if (preferredModelId && preferredModelId.trim()) {
    const clean = preferredModelId.trim();
    const rawProv = (preferredProvider ?? '').trim().toLowerCase() as ProviderId;
    if (VALID_PROVIDERS.has(rawProv)) pushUnique(rawProv, clean);
    else if (clean.includes('/')) pushUnique('openrouter', clean);
    else if (clean.startsWith('gemini-')) pushUnique('gemini', clean);
  }
  pushUnique(DEFAULT_MOTION_PROVIDER, DEFAULT_MOTION_MODEL);
  pushUnique('gemini', 'gemini-4-hydrogen');
  pushUnique('gemini', 'gemini-4-carbon');
  pushUnique('openrouter', 'openrouter/auto');
  const [primary, ...fallbacks] = candidates;
  return { primary, fallbacks };
}

function normalizeSfxCues(raw: unknown, durationSec: number): MotionSfxCue[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set<string>(VALID_SFX_TYPES);
  const out: MotionSfxCue[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawType = String(obj.type ?? '').trim().toLowerCase();
    if (!allowed.has(rawType)) continue;
    const rawTime = Number(obj.timeSec);
    if (!Number.isFinite(rawTime)) continue;
    const timeSec = Number(Math.max(0, Math.min(durationSec - 0.05, rawTime)).toFixed(3));
    const rawVol = Number(obj.volume);
    const volume = Number.isFinite(rawVol) ? Math.max(0.05, Math.min(1, Number(rawVol.toFixed(2)))) : 0.6;
    out.push({ timeSec, type: rawType as MotionSfxType, volume });
  }
  return out.sort((a, b) => a.timeSec - b.timeSec).slice(0, 48);
}

export function validateSceneCodeSafety(code: string): { ok: true } | { ok: false; error: string } {
  if (!code.trim()) return { ok: false, error: 'Wygenerowany kod sceny jest pusty.' };
  if (!/export\s+(?:const|function)\s+MotionScene\b/.test(code)) {
    return { ok: false, error: 'Brak wymaganego eksportu `export const MotionScene`.' };
  }
  let m: RegExpExecArray | null;
  DISALLOWED_IMPORT_RE.lastIndex = 0;
  while ((m = DISALLOWED_IMPORT_RE.exec(code)) !== null) {
    const pkg = m[1].trim();
    if (pkg !== 'react' && pkg !== 'remotion') {
      return { ok: false, error: `Niedozwolony import "${pkg}" — dozwolone wyłącznie "react" i "remotion".` };
    }
  }
  if (DISALLOWED_API_RE.test(code)) {
    return { ok: false, error: 'Kod sceny zawiera niedozwolone odwołanie sieciowe lub środowiskowe (URL/require/process).' };
  }
  return { ok: true };
}

export function parseMotionSceneResponse(
  raw: string,
  durationSec: number,
  meta: { provider: ProviderId; modelId: string },
): MotionScenePayload {
  const tsxMatch = raw.match(/```(?:tsx|typescript|ts|jsx)\s*\n([\s\S]*?)```/i);
  const jsonMatch = raw.match(/```json\s*\n([\s\S]*?)```/i);
  const code = (tsxMatch ? tsxMatch[1] : raw).trim();
  let title = 'NEXUS Motion Reel';
  let sfx: MotionSfxCue[] = [];
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1].trim()) as { title?: unknown; sfx?: unknown };
      if (typeof parsed.title === 'string' && parsed.title.trim()) title = parsed.title.trim().slice(0, 80);
      sfx = normalizeSfxCues(parsed.sfx, durationSec);
    } catch {
      // Keep default empty sfx; runner synthesizes fallback cues if enabled.
    }
  }
  return { title, code, sfx, provider: meta.provider, modelId: meta.modelId };
}

export function parseVisionAuditResponse(raw: string): MotionVisionAuditResult {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) {
    return { approved: true, score: 7, issues: [], fixInstructions: '' };
  }
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    const score = Number.isFinite(Number(parsed.score)) ? Math.max(1, Math.min(10, Number(parsed.score))) : 7;
    const issues = Array.isArray(parsed.issues)
      ? parsed.issues.map((x) => String(x).trim()).filter(Boolean)
      : [];
    const approved = typeof parsed.approved === 'boolean' ? parsed.approved : score >= 7 && issues.length === 0;
    const fixInstructions = typeof parsed.fixInstructions === 'string' ? parsed.fixInstructions.trim() : '';
    return { approved, score, issues, fixInstructions };
  } catch {
    return { approved: true, score: 7, issues: [], fixInstructions: '' };
  }
}

async function callMotionModel(opts: {
  req: MotionGenerateRequest;
  system: string;
  user: string;
  images?: Array<{ mimeType: string; data: string }>;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<{ text: string; provider: ProviderId; modelId: string }> {
  killSwitch.assertAuthorized();
  const { primary, fallbacks } = buildMotionModelChain(opts.req.provider, opts.req.modelId);
  const effort: ReasoningEffort = opts.req.effort ?? DEFAULT_MOTION_EFFORT;
  let accumulated = '';
  let resolvedProvider = primary.provider;
  let resolvedModel = primary.modelId;
  let routeError: string | null = null;

  await routeChatStream(
    {
      botId: 'motion-studio',
      botName: 'NEXUS Motion Studio',
      mode: 'auto_fallback',
      primary,
      fallbacks,
      freePoolIds: [],
      useOpenRouterFreeAuto: false,
      params: {
        temperature: opts.temperature ?? 0.45,
        maxTokens: opts.maxTokens ?? 16384,
        effort,
      },
      messages: [
        { role: 'system', content: opts.system },
        { role: 'user', content: opts.user, images: opts.images },
      ],
    },
    (ev) => {
      if (ev.type === 'delta') {
        accumulated = ev.replace ? ev.text : accumulated + ev.text;
      } else if (ev.type === 'meta') {
        resolvedProvider = ev.provider;
        resolvedModel = ev.modelId;
      } else if (ev.type === 'done' && ev.modelId) {
        resolvedProvider = ev.provider;
        resolvedModel = ev.modelId;
      } else if (ev.type === 'error') {
        routeError = ev.message;
      }
    },
    opts.signal,
  );

  if (routeError && !accumulated.trim()) {
    throw new Error(`Model Motion Studio (${resolvedModel}) nie odpowiedział: ${routeError}`);
  }
  return { text: accumulated, provider: resolvedProvider, modelId: resolvedModel };
}

export async function generateMotionSceneWithAi(
  req: MotionGenerateRequest,
  signal?: AbortSignal,
): Promise<MotionScenePayload> {
  const { system, user } = buildMotionScenePrompt(req);
  const res = await callMotionModel({ req, system, user, signal });
  return parseMotionSceneResponse(res.text, req.durationSec, { provider: res.provider, modelId: res.modelId });
}

export async function fixMotionSceneCompileWithAi(
  code: string,
  compilerError: string,
  req: MotionGenerateRequest,
  signal?: AbortSignal,
): Promise<MotionScenePayload> {
  const { system, user } = buildMotionCompileFixPrompt(code, compilerError, req);
  const res = await callMotionModel({ req, system, user, temperature: 0.25, signal });
  return parseMotionSceneResponse(res.text, req.durationSec, { provider: res.provider, modelId: res.modelId });
}

export async function auditMotionFramesWithVision(
  frames: MotionPreviewFrame[],
  req: MotionGenerateRequest,
  signal?: AbortSignal,
): Promise<MotionVisionAuditResult> {
  const timestamps = frames.map((f) => f.timeSec);
  const { system, user } = buildMotionVisionAuditPrompt(req, timestamps);
  const images = frames.map((f) => ({ mimeType: 'image/png', data: f.base64 }));
  const res = await callMotionModel({ req, system, user, images, temperature: 0.2, maxTokens: 4096, signal });
  return parseVisionAuditResponse(res.text);
}

export async function fixMotionSceneVisionWithAi(
  code: string,
  audit: MotionVisionAuditResult,
  req: MotionGenerateRequest,
  signal?: AbortSignal,
): Promise<MotionScenePayload> {
  const { system, user } = buildMotionVisionFixPrompt(code, audit, req);
  const res = await callMotionModel({ req, system, user, temperature: 0.35, signal });
  return parseMotionSceneResponse(res.text, req.durationSec, { provider: res.provider, modelId: res.modelId });
}
