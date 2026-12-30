import { readFileSync } from 'node:fs';
import path from 'node:path';

export interface ComfyWorkflowParams {
  prompt: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  seed?: number;
}

const WORKFLOW_DIR = path.resolve(process.cwd(), 'workflows', 'comfyui');

function replacePlaceholders(value: unknown, map: Record<string, string | number>): unknown {
  if (typeof value === 'string') {
    if (value === '{{WIDTH}}' || value === '{{HEIGHT}}' || value === '{{SEED}}') {
      return map[value];
    }
    let out = value;
    for (const [k, v] of Object.entries(map)) {
      out = out.replaceAll(k, String(v));
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((item) => replacePlaceholders(item, map));
  }
  if (value && typeof value === 'object') {
    const obj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      obj[k] = replacePlaceholders(v, map);
    }
    return obj;
  }
  return value;
}

export function loadComfyWorkflow(
  kind: 'image' | 'video',
  params: ComfyWorkflowParams,
): Record<string, unknown> {
  const filename = kind === 'image' ? 'default_image_gen.json' : 'default_video_gen.json';
  const fullPath = path.join(WORKFLOW_DIR, filename);
  const raw = JSON.parse(readFileSync(fullPath, 'utf8')) as Record<string, unknown>;
  const map: Record<string, string | number> = {
    '{{PROMPT}}': params.prompt,
    '{{NEGATIVE_PROMPT}}': params.negativePrompt ?? 'low quality, blurry, watermark, distorted',
    '{{WIDTH}}': params.width ?? (kind === 'image' ? 1024 : 768),
    '{{HEIGHT}}': params.height ?? (kind === 'image' ? 1024 : 512),
    '{{SEED}}': params.seed ?? Math.floor(Math.random() * 2_000_000_000),
  };
  return replacePlaceholders(raw, map) as Record<string, unknown>;
}
