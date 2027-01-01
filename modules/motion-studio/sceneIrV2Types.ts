import { z } from 'zod';

export const MotionQualityProfileSchema = z.enum([
  'preview_540p',
  'standard_1080p',
  'high_1440p',
  'ultra_4k',
]);

export const MotionAspectSchema = z.enum(['9:16', '16:9', '1:1']);
export const MotionSfxTypeSchema = z.enum(['whoosh', 'pop', 'tick', 'click', 'riser', 'impact']);

export type MotionQualityProfile = z.infer<typeof MotionQualityProfileSchema>;
export type MotionAspect = z.infer<typeof MotionAspectSchema>;

export interface ProfileRenderMode {
  segmented: boolean;
  concurrency: number;
  note?: string;
}

export const PROFILE_RENDER_MODES: Record<MotionQualityProfile, ProfileRenderMode> = {
  preview_540p: { segmented: false, concurrency: 2 },
  standard_1080p: { segmented: false, concurrency: 2 },
  high_1440p: {
    segmented: true,
    concurrency: 1,
    note: 'Segment mode with concurrency=1 recommended for 6 GB VRAM (RTX 2060).',
  },
  ultra_4k: {
    segmented: true,
    concurrency: 1,
    note: 'Segment mode with concurrency=1 required for 6 GB VRAM (RTX 2060).',
  },
};

export function getProfileRenderMode(profile: MotionQualityProfile = 'standard_1080p'): ProfileRenderMode {
  return PROFILE_RENDER_MODES[profile];
}

export function resolveProfileDimensions(
  aspect: MotionAspect,
  profile: MotionQualityProfile = 'standard_1080p',
): { width: number; height: number } {
  if (profile === 'preview_540p') {
    if (aspect === '16:9') return { width: 960, height: 540 };
    if (aspect === '1:1') return { width: 540, height: 540 };
    return { width: 540, height: 960 };
  }
  if (profile === 'high_1440p') {
    if (aspect === '16:9') return { width: 2560, height: 1440 };
    if (aspect === '1:1') return { width: 1440, height: 1440 };
    return { width: 1440, height: 2560 };
  }
  if (profile === 'ultra_4k') {
    if (aspect === '16:9') return { width: 3840, height: 2160 };
    if (aspect === '1:1') return { width: 2160, height: 2160 };
    return { width: 2160, height: 3840 };
  }
  if (aspect === '16:9') return { width: 1920, height: 1080 };
  if (aspect === '1:1') return { width: 1080, height: 1080 };
  return { width: 1080, height: 1920 };
}

export const ProjectAssetKindSchema = z.enum(['image', 'video', 'audio', 'font', 'lottie', 'other']);

export const ProjectAssetSchema = z.object({
  id: z.string().trim().min(1).max(80),
  kind: ProjectAssetKindSchema,
  vaultAssetId: z.string().trim().min(1).max(120).optional(),
  relativePath: z.string().trim().min(1).max(300),
  sha256: z.string().trim().regex(/^[a-fA-F0-9]{64}$/),
});

export const LayerEasingSchema = z.enum([
  'linear',
  'ease_in',
  'ease_out',
  'ease_in_out',
  'spring',
]);

export const LayerKeyframeSchema = z.object({
  frame: z.number().int().min(0),
  property: z.enum(['x', 'y', 'z', 'scale', 'rotateX', 'rotateY', 'rotateZ', 'opacity']).optional(),
  value: z.number().finite(),
  easing: LayerEasingSchema.default('ease_in_out'),
});

export const SceneLayerSchema = z.object({
  id: z.string().trim().min(1).max(80),
  kind: z.enum(['text', 'media', 'shape', 'map', 'ui_card', 'overlay']).default('overlay'),
  assetId: z.string().trim().min(1).max(80).optional(),
  x: z.number().finite().default(0),
  y: z.number().finite().default(0),
  z: z.number().finite().default(0),
  scale: z.number().finite().min(0.01).max(20).default(1),
  rotateX: z.number().finite().min(-360).max(360).default(0),
  rotateY: z.number().finite().min(-360).max(360).default(0),
  rotateZ: z.number().finite().min(-360).max(360).default(0),
  opacity: z.number().finite().min(0).max(1).default(1),
  keyframes: z.array(LayerKeyframeSchema).default([]),
});

export const SceneV2MetaFields = {
  id: z.string().trim().min(1).max(80).optional(),
  seed: z.number().int().min(0).max(2_147_483_647).optional(),
  durationFrames: z.number().int().min(1).max(3600).optional(),
  dependsOn: z.array(z.string().trim().min(1).max(80)).optional(),
  layers: z.array(SceneLayerSchema).optional(),
};

export const AudioTrackKindSchema = z.enum(['sfx', 'music', 'voiceover']);

export const MotionSfxCueSchema = z.object({
  timeSec: z.number().finite().min(0),
  type: MotionSfxTypeSchema,
  volume: z.number().finite().min(0.05).max(1).default(0.7),
});

export const AudioTrackSchema = z.object({
  id: z.string().trim().min(1).max(80),
  kind: AudioTrackKindSchema,
  assetId: z.string().trim().min(1).max(80).optional(),
  relativePath: z.string().trim().min(1).max(300).optional(),
  volume: z.number().finite().min(0).max(2).default(1),
  startSec: z.number().finite().min(0).default(0),
  cues: z.array(MotionSfxCueSchema).optional(),
});

export type ProjectAsset = z.infer<typeof ProjectAssetSchema>;
export type LayerEasing = z.infer<typeof LayerEasingSchema>;
export type LayerKeyframe = z.infer<typeof LayerKeyframeSchema>;
export type SceneLayer = z.infer<typeof SceneLayerSchema>;
export type AudioTrackKind = z.infer<typeof AudioTrackKindSchema>;
export type AudioTrack = z.infer<typeof AudioTrackSchema>;
