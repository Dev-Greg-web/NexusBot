import { z } from 'zod';
import { MotionTransitionSchema } from './sceneIrSchema.ts';

const HexColorSchema = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/);

export const ProjectStyleProfileSchema = z.object({
  projectId: z.string().trim().min(3).max(64),
  sourceRefs: z.array(
    z.object({
      fileName: z.string().trim().min(1).max(200),
      sha256: z.string().trim().regex(/^[a-fA-F0-9]{64}$/),
      kind: z.enum(['video', 'image', 'audio']),
    }),
  ).min(1).max(5),
  palette: z.object({
    bg: HexColorSchema.default('#060811'),
    primary: HexColorSchema.default('#38BDF8'),
    secondary: HexColorSchema.default('#0EA5E9'),
    accent: HexColorSchema.default('#A78BFA'),
    text: HexColorSchema.default('#F8FAFC'),
  }),
  typography: z.object({
    headingStyle: z.string().trim().min(1).max(80).default('SF Pro Display'),
    weight: z.enum(['regular', 'medium', 'semibold', 'bold', 'extrabold']).default('bold'),
    tracking: z.string().trim().max(32).default('-0.025em'),
  }),
  cutRhythmSec: z.number().finite().min(0.4).max(15).default(2.5),
  cameraEnergy: z.enum(['calm', 'dynamic', 'aggressive']).default('dynamic'),
  lightingStyle: z.string().trim().min(1).max(120).default('dramatic rim lighting with soft atmospheric glow'),
  transitionPreference: z.array(MotionTransitionSchema).min(1).max(4).default(['zoom_blur']),
  compositionDensity: z.enum(['minimal', 'balanced', 'dense']).default('balanced'),
  visualNotes: z.string().trim().max(600).default(''),
  audioEnergyLufs: z.number().finite().min(-70).max(0).optional(),
  analyzedAt: z.string().trim().min(10).max(64),
});

export type ProjectStyleProfile = z.infer<typeof ProjectStyleProfileSchema>;

export function extractStyleProfileJson(raw: string): string | null {
  const cleaned = raw
    .replace(/<(?:think|thought|reasoning)>[\s\S]*?<\/(?:think|thought|reasoning)>/gi, '')
    .trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : cleaned).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  return candidate.slice(start, end + 1);
}
