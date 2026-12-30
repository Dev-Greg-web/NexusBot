import type { ProviderId } from '../../shared/contracts/types.ts';
import {
  VALID_SFX_TYPES,
  type MotionScenePayload,
  type MotionSfxCue,
  type MotionSfxType,
  type MotionStoryboard,
  type MotionStoryboardScene,
  type MotionVisionAuditResult,
} from './motionTypes.ts';

const DISALLOWED_IMPORT_RE = /import\s+(?:type\s+)?[\s\S]*?\s+from\s+['"]([^'"]+)['"]/g;
const DISALLOWED_API_RE = /\b(require\s*\(|process\.env|child_process|fs\.readFile|https?:\/\/)/i;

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

const GENERIC_BOILERPLATE_RULES: Array<{ label: string; re: RegExp }> = [
  { label: 'Explore the Future', re: /\bExplore the Future\b/i },
  { label: 'Realtime insights', re: /\bRealtime insights\b/i },
  { label: 'Dashboard', re: /\bDashboard\b/i },
];

export function validateSceneCodeQuality(
  code: string,
  prompt: string,
  storyboard?: MotionStoryboard,
): { ok: true } | { ok: false; error: string } {
  const promptLower = prompt.toLowerCase();
  for (const rule of GENERIC_BOILERPLATE_RULES) {
    if (rule.re.test(code) && !rule.re.test(promptLower)) {
      return {
        ok: false,
        error: `Wykryto generyczny szablon ("${rule.label}") niezgodny z promptem użytkownika. Przebuduj sceny tak, aby wprost pokazywały temat z promptu.`,
      };
    }
  }
  if (storyboard && storyboard.scenes.length >= 2) {
    const seqCount = (code.match(/<Sequence\b/g) ?? []).length;
    if (seqCount < 2) {
      return {
        ok: false,
        error: `Kod zawiera tylko ${seqCount} blok(ów) <Sequence>, a storyboard wymaga ${storyboard.scenes.length} dynamicznych scen. Rozbij animację na osobne <Sequence> dla każdej sceny.`,
      };
    }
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
      // Keep default empty sfx; runner synthesizes cues if enabled.
    }
  }
  return { title, code, sfx, provider: meta.provider, modelId: meta.modelId };
}

export function parseMotionStoryboardResponse(
  raw: string,
  durationSec: number,
  meta: { provider: ProviderId; modelId: string },
): MotionStoryboard {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new Error('Model nie zwrócił poprawnego scenariusza JSON (Storyboard).');
  }
  const parsed = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
  const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];
  const scenes: MotionStoryboardScene[] = rawScenes
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .slice(0, 8)
    .map((s, idx) => ({
      id: idx + 1,
      startSec: Math.max(0, Math.min(durationSec, Number(s.startSec) || (idx * durationSec) / Math.max(1, rawScenes.length))),
      endSec: Math.max(0.5, Math.min(durationSec, Number(s.endSec) || ((idx + 1) * durationSec) / Math.max(1, rawScenes.length))),
      visualGoal: String(s.visualGoal ?? '').trim().slice(0, 220),
      camera3d: String(s.camera3d ?? '').trim().slice(0, 140),
      motion: String(s.motion ?? '').trim().slice(0, 180),
      keyElements: Array.isArray(s.keyElements) ? s.keyElements.map((x) => String(x).trim()).filter(Boolean).slice(0, 8) : [],
      onScreenText: String(s.onScreenText ?? '').trim().slice(0, 120),
    }));
  if (scenes.length < 2) {
    throw new Error('Scenariusz (Storyboard) zawiera za mało scen — wymagane co najmniej 2–6 dynamicznych scen.');
  }
  const palette = Array.isArray(parsed.palette)
    ? parsed.palette.map((c) => String(c).trim()).filter(Boolean).slice(0, 6)
    : [];
  const title = typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim().slice(0, 80) : 'NEXUS Motion Reel';
  return { title, palette, scenes, provider: meta.provider, modelId: meta.modelId };
}

export function parseVisionAuditResponse(raw: string): MotionVisionAuditResult {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) {
    return {
      approved: false,
      score: 1,
      topicMatches: false,
      issues: ['Nie udało się odczytać werdyktu Vision (brak poprawnego JSON).'],
      fixInstructions: 'Wygeneruj czytelne sceny ściśle zgodne z promptem i powtórz audyt Vision.',
    };
  }
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    const score = Number.isFinite(Number(parsed.score)) ? Math.max(1, Math.min(10, Number(parsed.score))) : 1;
    const topicMatches = parsed.topicMatches !== false;
    const issues = Array.isArray(parsed.issues) ? parsed.issues.map((x) => String(x).trim()).filter(Boolean) : [];
    const approved = topicMatches && (typeof parsed.approved === 'boolean' ? parsed.approved : score >= 7 && issues.length === 0) && score >= 7;
    const fixInstructions = typeof parsed.fixInstructions === 'string' ? parsed.fixInstructions.trim() : '';
    return { approved, score, topicMatches, issues, fixInstructions };
  } catch {
    return {
      approved: false,
      score: 1,
      topicMatches: false,
      issues: ['Błąd parsowania JSON z audytu Vision.'],
      fixInstructions: 'Popraw sceny zgodnie z promptem i powtórz audyt Vision.',
    };
  }
}
