import type { ProviderId } from '../../shared/contracts/types.ts';
import { callMotionModel } from './motionModelClient.ts';
import { parseAndValidateSceneIr, type CinematicSceneIR } from './sceneIrSchema.ts';
import type { ProjectStyleProfile } from './styleProfileSchema.ts';
import { getVideoStylePreset } from './videoStylePresets.ts';
import type { MotionGenerateRequest } from './motionTypes.ts';

const MAX_REPAIR_ATTEMPTS = 2;
const REPAIR_JSON_CHAR_LIMIT = 4500;

export interface DirectorResult {
  ir: CinematicSceneIR;
  provider: ProviderId;
  modelId: string;
  repairAttempts: number;
}

export function buildDirectorPrompt(
  req: MotionGenerateRequest,
  styleProfile?: ProjectStyleProfile | null,
): { system: string; user: string } {
  const profile = req.profile ?? 'standard_1080p';
  const applyStyle = Boolean(
    styleProfile && (!req.projectId || styleProfile.projectId === req.projectId),
  );
  const system = [
    'You are NEXUS AI Director. Return ONLY a single compact JSON object matching CinematicSceneIR (no markdown explanations, no JSX, no code).',
    'Allowed scene types (2 to 6 scenes; mix consciously for strong visual rhythm):',
    '1. "map_3d_flyover": { type, durationWeight?, from:[lng,lat], to:[lng,lat], routeCoords?:[[lng,lat],...], label, subtitle?, zoom(8..18), pitch(0..75), bearing(-180..180), pinDrop:bool }',
    '2. "app_showcase_3d": { type, durationWeight?, headline, subheadline?, searchText?, mockCards:[{title,metric?,badge?,description?}], accentColor?:"#RRGGBB", cameraTilt:{rotateX(-35..35),rotateY(-35..35)}, zoomTarget?(0.8..1.5) }',
    '3. "kinetic_title": { type, durationWeight?, headline, words?:string[], kicker?, emphasisWord?, backgroundStyle:"aurora"|"mesh"|"radial_glow" }',
    '4. "progress_reveal": { type, durationWeight?, label, fromPct(0..100), toPct(0..100), doneText, brandText? }',
    '5. "three_d_scene": { type, durationWeight?, headline?, subheadline?, stagePreset:"glass_monoliths"|"orbital_rings"|"cyber_prism", cameraPreset:"orbit"|"dolly_in"|"tracking"|"tilt_reveal", cameraIntensity?(0.2..2), backdropPreset:"aurora_nebula"|"neon_grid"|"liquid_gradient"|"film_grain_glow", particleCount?(0..160) }',
    '6. "shader_backdrop": { type, durationWeight?, preset:"aurora_nebula"|"neon_grid"|"liquid_gradient"|"film_grain_glow", headline?, subheadline?, speed?(0.1..4), glowIntensity?(0.1..2) }',
    'Allowed transitions: "zoom_blur"|"whip_pan"|"cross_dissolve"|"flash_cut".',
    'Allowed style.preset: "apple_dark"|"linear_indigo"|"maplibre_neon"|"cyber_cyan"|"warm_editorial".',
    'Allowed sfx[].type: "whoosh"|"pop"|"tick"|"click"|"riser"|"impact".',
    'Use realistic coordinates when locations are mentioned (e.g. Warsaw [21.0122,52.2297], Times Square [-73.9855,40.7580], Krakow [19.9450,50.0647], London [-0.1276,51.5072]).',
    'Rules: Match user prompt language for all visible labels/headlines. NEVER use generic placeholders like "Dashboard", "Explore the Future", or standalone "AI". When mentioning AI models, use current models (Gemini 4, GPT-5, Claude Sonnet, Llama 4, Groq) — NEVER "Gemini 2.5". Keep JSON concise (~500-1100 tokens).',
  ].join('\n');

  const styleBlock = applyStyle && styleProfile
    ? [
        `PROJECT_STYLE_PROFILE (isolated for projectId=${styleProfile.projectId}):`,
        `palette=${JSON.stringify(styleProfile.palette)}`,
        `typography=${JSON.stringify(styleProfile.typography)}`,
        `cutRhythmSec=${styleProfile.cutRhythmSec}, cameraEnergy=${styleProfile.cameraEnergy}, compositionDensity=${styleProfile.compositionDensity}`,
        `lightingStyle=${styleProfile.lightingStyle}`,
        `transitionPreference=${styleProfile.transitionPreference.join(',')}`,
        styleProfile.visualNotes ? `visualNotes=${styleProfile.visualNotes}` : '',
      ].filter(Boolean).join('\n')
    : '';

  const preset = req.stylePresetId ? getVideoStylePreset(req.stylePresetId) : null;
  const presetLine = preset
    ? `STYLE_PRESET=${preset.name} (${preset.id}): ${preset.promptDirectives}${req.customStyle ? ` Custom: ${req.customStyle}` : ''}`
    : '';
  const extraControls = [
    req.backgroundMode ? `backgroundMode=${req.backgroundMode}` : '',
    req.pacing ? `pacing=${req.pacing}` : '',
    req.threeDLevel ? `threeDLevel=${req.threeDLevel}` : '',
  ].filter(Boolean).join(', ');

  const user = [
    `Prompt: ${req.prompt}`,
    `Specs: durationSec=${req.durationSec}, fps=${req.fps}, aspect=${req.aspectRatio}, profile=${profile}, enableSfx=${req.enableSfx}`,
    ...(presetLine ? [presetLine] : []),
    ...(extraControls ? [`ProductionControls: ${extraControls}`] : []),
    ...(styleBlock ? [styleBlock] : []),
    'Output JSON shape:',
    '{"project":{"title":"...","durationSec":' + req.durationSec + ',"fps":' + req.fps + ',"aspect":"' + req.aspectRatio + '","profile":"' + profile + '"},"style":{"preset":"maplibre_neon","primaryColor":"#38BDF8","accentColor":"#A78BFA","bgColor":"#060811","fontFamily":"SF Pro Display"},"scenes":[...],"transitions":["zoom_blur","whip_pan"],"sfx":[{"timeSec":0.2,"type":"whoosh","volume":0.7}]}',
  ].join('\n');

  return { system, user };
}

export function buildDirectorRepairPrompt(
  rawPrevious: string,
  validationError: string,
  req: MotionGenerateRequest,
): { system: string; user: string } {
  const snippet = rawPrevious.slice(0, REPAIR_JSON_CHAR_LIMIT);
  const system = 'Fix the CinematicSceneIR JSON strictly to pass schema validation. Return ONLY valid JSON. Never use "Dashboard", "Explore the Future", or standalone "AI".';
  const user = [
    `User prompt: ${req.prompt.slice(0, 300)}`,
    `Specs: durationSec=${req.durationSec}, fps=${req.fps}, aspect=${req.aspectRatio}, profile=${req.profile ?? 'standard_1080p'}`,
    `Validation error: ${validationError.slice(0, 600)}`,
    `Previous JSON (truncated):\n${snippet}`,
  ].join('\n\n');
  return { system, user };
}

export async function directCinematicSceneIr(
  req: MotionGenerateRequest,
  signal?: AbortSignal,
  deps?: {
    callModel?: typeof callMotionModel;
    styleProfile?: ProjectStyleProfile | null;
  },
): Promise<DirectorResult> {
  const runModel = deps?.callModel ?? callMotionModel;
  const profile = req.profile ?? 'standard_1080p';
  const overrides = {
    durationSec: req.durationSec,
    fps: req.fps,
    aspect: req.aspectRatio,
    profile,
  };

  const initial = buildDirectorPrompt(req, deps?.styleProfile);
  let res = await runModel({
    req,
    system: initial.system,
    user: initial.user,
    temperature: 0.4,
    maxTokens: 2048,
    signal,
  });

  let check = parseAndValidateSceneIr(res.text, overrides);
  if (check.ok) {
    return { ir: check.ir, provider: res.provider, modelId: res.modelId, repairAttempts: 0 };
  }

  let repairAttempts = 0;
  let lastError = check.error;
  let lastText = res.text;

  for (let attempt = 1; attempt <= MAX_REPAIR_ATTEMPTS; attempt++) {
    repairAttempts = attempt;
    const repair = buildDirectorRepairPrompt(lastText, lastError, req);
    res = await runModel({
      req,
      system: repair.system,
      user: repair.user,
      temperature: 0.2,
      maxTokens: 2048,
      signal,
    });
    check = parseAndValidateSceneIr(res.text, overrides);
    if (check.ok) {
      return { ir: check.ir, provider: res.provider, modelId: res.modelId, repairAttempts };
    }
    lastError = check.error;
    lastText = res.text;
  }

  throw new Error(`AI Director nie wygenerował poprawnego CinematicSceneIR po ${repairAttempts} naprawach: ${lastError}`);
}
