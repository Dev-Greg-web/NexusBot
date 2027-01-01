import { z } from 'zod';
import {
  AudioTrackSchema,
  MotionAspectSchema,
  MotionQualityProfileSchema,
  MotionSfxCueSchema,
  MotionSfxTypeSchema,
  ProjectAssetSchema,
  SceneV2MetaFields,
  getProfileRenderMode,
  resolveProfileDimensions,
  type AudioTrack,
  type LayerKeyframe,
  type MotionAspect,
  type MotionQualityProfile,
  type ProjectAsset,
  type SceneLayer,
} from './sceneIrV2Types.ts';

export {
  AudioTrackSchema,
  MotionAspectSchema,
  MotionQualityProfileSchema,
  MotionSfxCueSchema,
  MotionSfxTypeSchema,
  ProjectAssetSchema,
  getProfileRenderMode,
  resolveProfileDimensions,
};
export type { AudioTrack, LayerKeyframe, MotionAspect, MotionQualityProfile, ProjectAsset, SceneLayer };

export const MotionFpsSchema = z.union([z.literal(30), z.literal(60)]);
export const MotionTransitionSchema = z.enum(['zoom_blur', 'whip_pan', 'cross_dissolve', 'flash_cut']);
export const MotionStylePresetSchema = z.enum([
  'apple_dark',
  'linear_indigo',
  'maplibre_neon',
  'cyber_cyan',
  'warm_editorial',
]);

export const LngLatSchema = z.tuple([
  z.number().finite().min(-180).max(180),
  z.number().finite().min(-85).max(85),
]);

export const Map3DFlyoverSceneSchema = z.object({
  ...SceneV2MetaFields,
  type: z.literal('map_3d_flyover'),
  durationWeight: z.number().finite().min(0.4).max(4).optional(),
  from: LngLatSchema,
  to: LngLatSchema,
  routeCoords: z.array(LngLatSchema).min(2).max(24).optional(),
  label: z.string().trim().min(1).max(60),
  subtitle: z.string().trim().max(90).optional(),
  zoom: z.number().finite().min(8).max(18).default(14.5),
  pitch: z.number().finite().min(0).max(75).default(60),
  bearing: z.number().finite().min(-180).max(180).default(-20),
  pinDrop: z.boolean().default(true),
});

export const MockCardSchema = z.object({
  title: z.string().trim().min(1).max(48),
  metric: z.string().trim().max(24).optional(),
  badge: z.string().trim().max(24).optional(),
  description: z.string().trim().max(90).optional(),
});

export const AppShowcase3DSceneSchema = z.object({
  ...SceneV2MetaFields,
  type: z.literal('app_showcase_3d'),
  durationWeight: z.number().finite().min(0.4).max(4).optional(),
  headline: z.string().trim().min(1).max(70),
  subheadline: z.string().trim().max(110).optional(),
  searchText: z.string().trim().max(64).optional(),
  mockCards: z.array(MockCardSchema).min(1).max(4),
  accentColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  cameraTilt: z.object({
    rotateX: z.number().finite().min(-35).max(35).default(14),
    rotateY: z.number().finite().min(-35).max(35).default(-14),
  }).default({ rotateX: 14, rotateY: -14 }),
  zoomTarget: z.number().finite().min(0.8).max(1.5).optional(),
});

export const KineticTitleSceneSchema = z.object({
  ...SceneV2MetaFields,
  type: z.literal('kinetic_title'),
  durationWeight: z.number().finite().min(0.4).max(4).optional(),
  headline: z.string().trim().min(1).max(80),
  words: z.array(z.string().trim().min(1).max(28)).min(1).max(10).optional(),
  kicker: z.string().trim().max(48).optional(),
  emphasisWord: z.string().trim().max(32).optional(),
  backgroundStyle: z.enum(['aurora', 'mesh', 'radial_glow']).default('aurora'),
});

export const ProgressRevealSceneSchema = z.object({
  ...SceneV2MetaFields,
  type: z.literal('progress_reveal'),
  durationWeight: z.number().finite().min(0.4).max(4).optional(),
  label: z.string().trim().min(1).max(60),
  fromPct: z.number().finite().min(0).max(100).default(72),
  toPct: z.number().finite().min(0).max(100).default(100),
  doneText: z.string().trim().min(1).max(64),
  brandText: z.string().trim().max(48).optional(),
});

export const ShaderPresetSchema = z.enum(['aurora_nebula', 'neon_grid', 'liquid_gradient', 'film_grain_glow']);

export const ThreeDSceneSchema = z.object({
  ...SceneV2MetaFields,
  type: z.literal('three_d_scene'),
  durationWeight: z.number().finite().min(0.4).max(4).optional(),
  headline: z.string().trim().max(80).optional(),
  subheadline: z.string().trim().max(120).optional(),
  stagePreset: z.enum(['glass_monoliths', 'orbital_rings', 'cyber_prism']).default('glass_monoliths'),
  cameraPreset: z.enum(['orbit', 'dolly_in', 'tracking', 'tilt_reveal']).default('orbit'),
  cameraIntensity: z.number().finite().min(0.2).max(2).default(1),
  backdropPreset: ShaderPresetSchema.default('aurora_nebula'),
  particleCount: z.number().int().min(0).max(160).default(42),
  modelAssetPath: z.string().trim().max(300).optional(),
});

export const ShaderBackdropSceneSchema = z.object({
  ...SceneV2MetaFields,
  type: z.literal('shader_backdrop'),
  durationWeight: z.number().finite().min(0.4).max(4).optional(),
  preset: ShaderPresetSchema.default('aurora_nebula'),
  headline: z.string().trim().max(80).optional(),
  subheadline: z.string().trim().max(120).optional(),
  speed: z.number().finite().min(0.1).max(4).default(1),
  glowIntensity: z.number().finite().min(0.1).max(2).default(1),
});

export const CinematicSceneSchema = z.discriminatedUnion('type', [
  Map3DFlyoverSceneSchema,
  AppShowcase3DSceneSchema,
  KineticTitleSceneSchema,
  ProgressRevealSceneSchema,
  ThreeDSceneSchema,
  ShaderBackdropSceneSchema,
]);

export const CinematicSceneIRSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]).optional(),
  projectId: z.string().uuid().optional(),
  styleProfileRef: z.string().trim().min(1).max(120).optional(),
  assets: z.array(ProjectAssetSchema).optional(),
  audioTracks: z.array(AudioTrackSchema).optional(),
  project: z.object({
    title: z.string().trim().min(1).max(80),
    durationSec: z.number().finite().min(6).max(30),
    fps: MotionFpsSchema.default(30),
    aspect: MotionAspectSchema.default('9:16'),
    profile: MotionQualityProfileSchema.default('standard_1080p'),
  }),
  style: z.object({
    preset: MotionStylePresetSchema.default('maplibre_neon'),
    primaryColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).default('#38BDF8'),
    accentColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).default('#A78BFA'),
    bgColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).default('#060811'),
    fontFamily: z.string().trim().min(1).max(64).default('SF Pro Display'),
  }),
  scenes: z.array(CinematicSceneSchema).min(2).max(8),
  transitions: z.array(MotionTransitionSchema).default(['zoom_blur']),
  sfx: z.array(MotionSfxCueSchema).default([]),
  socialCaptions: z.object({
    youtube: z.string().max(4000).optional(),
    tiktok: z.string().max(2200).optional(),
    instagram: z.string().max(2200).optional(),
  }).optional(),
});

export type MotionTransition = z.infer<typeof MotionTransitionSchema>;
export type MotionStylePreset = z.infer<typeof MotionStylePresetSchema>;
export type Map3DFlyoverSceneIR = z.infer<typeof Map3DFlyoverSceneSchema>;
export type AppShowcase3DSceneIR = z.infer<typeof AppShowcase3DSceneSchema>;
export type KineticTitleSceneIR = z.infer<typeof KineticTitleSceneSchema>;
export type ProgressRevealSceneIR = z.infer<typeof ProgressRevealSceneSchema>;
export type ThreeDSceneIR = z.infer<typeof ThreeDSceneSchema>;
export type ShaderBackdropSceneIR = z.infer<typeof ShaderBackdropSceneSchema>;
export type CinematicSceneIRItem = z.infer<typeof CinematicSceneSchema>;
export type CinematicSceneIR = z.infer<typeof CinematicSceneIRSchema>;

const BANNED_GENERIC_RE = /\b(?:dashboard|explore the future)\b/i;
const OUTDATED_MODEL_RE = /\bgemini\s*2\.5\b/i;

function collectUserFacingStrings(ir: CinematicSceneIR): string[] {
  const texts: string[] = [ir.project.title];
  for (const s of ir.scenes) {
    if (s.type === 'map_3d_flyover') {
      texts.push(s.label, s.subtitle ?? '');
    } else if (s.type === 'app_showcase_3d') {
      texts.push(s.headline, s.subheadline ?? '', s.searchText ?? '');
      for (const c of s.mockCards) texts.push(c.title, c.metric ?? '', c.badge ?? '', c.description ?? '');
    } else if (s.type === 'kinetic_title') {
      texts.push(s.headline, s.kicker ?? '', s.emphasisWord ?? '', ...(s.words ?? []));
    } else if (s.type === 'three_d_scene' || s.type === 'shader_backdrop') {
      texts.push(s.headline ?? '', s.subheadline ?? '');
    } else {
      texts.push(s.label, s.doneText, s.brandText ?? '');
    }
  }
  return texts.filter(Boolean);
}

export function validateSceneIrContent(
  ir: CinematicSceneIR,
): { ok: true; ir: CinematicSceneIR } | { ok: false; error: string } {
  const texts = collectUserFacingStrings(ir);
  for (const t of texts) {
    if (BANNED_GENERIC_RE.test(t)) {
      return { ok: false, error: `Zabroniony generyczny tekst w Scene IR: "${t}". Użyj konkretnej treści z promptu.` };
    }
    if (OUTDATED_MODEL_RE.test(t)) {
      return { ok: false, error: `Przestarzała nazwa modelu w Scene IR: "${t}". Użyj aktualnych nazw (Gemini 4, GPT-5, Claude Sonnet, Llama 4, Groq).` };
    }
    if (/^\s*AI\s*$/i.test(t)) {
      return { ok: false, error: `Samodzielny napis "AI" jest zbyt generyczny. Użyj konkretnej nazwy lub hasła.` };
    }
  }
  const maxTime = Math.max(0.1, ir.project.durationSec - 0.05);
  const clampedSfx = ir.sfx.map((cue) => ({
    ...cue,
    timeSec: Number(Math.max(0, Math.min(maxTime, cue.timeSec)).toFixed(2)),
  }));
  return { ok: true, ir: { ...ir, sfx: clampedSfx } };
}

function extractJsonObject(raw: string): string | null {
  const cleaned = raw
    .replace(/<(?:think|thought|reasoning)>[\s\S]*?<\/(?:think|thought|reasoning)>/gi, '')
    .replace(/<(?:think|thought|reasoning)>[\s\S]*$/gi, '')
    .trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : cleaned).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  return candidate.slice(start, end + 1);
}

export function parseAndValidateSceneIr(
  rawText: string,
  overrides: {
    durationSec: number;
    fps: 30 | 60;
    aspect: MotionAspect;
    profile: MotionQualityProfile;
  },
): { ok: true; ir: CinematicSceneIR } | { ok: false; error: string } {
  const jsonStr = extractJsonObject(rawText);
  if (!jsonStr) {
    return { ok: false, error: 'Brak poprawnego obiektu JSON w odpowiedzi AI Director.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (err) {
    return { ok: false, error: `Nieprawidłowa składnia JSON: ${err instanceof Error ? err.message : String(err)}` };
  }

  const obj = (parsed && typeof parsed === 'object' ? { ...(parsed as Record<string, unknown>) } : {}) as Record<string, unknown>;
  const rawProject = (obj.project && typeof obj.project === 'object' ? obj.project : {}) as Record<string, unknown>;
  obj.project = {
    ...rawProject,
    durationSec: overrides.durationSec,
    fps: overrides.fps,
    aspect: overrides.aspect,
    profile: overrides.profile,
  };

  const validated = CinematicSceneIRSchema.safeParse(obj);
  if (!validated.success) {
    const details = validated.error.issues
      .slice(0, 8)
      .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
      .join('; ');
    return { ok: false, error: `Błąd walidacji CinematicSceneIR: ${details}` };
  }
  return validateSceneIrContent(validated.data);
}
