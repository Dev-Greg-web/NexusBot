#!/usr/bin/env node
/**
 * Optional CLI to generate lightweight 3s animated .webm preview loops
 * for each of the 15 Video Studio style presets using local ffmpeg.
 * Output: apps/frontend/public/style-previews/<id>.webm
 *
 * Usage: node scripts/generate-style-previews.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve(process.cwd(), 'apps', 'frontend', 'public', 'style-previews');

const PRESETS = [
  ['apple_keynote', '0x0A0A0C', '0x3B82F6'],
  ['aave_fintech', '0xFFFFFF', '0x7C3AED'],
  ['duolingo_playful', '0x58CC02', '0x1CB0F6'],
  ['linear_dark_saas', '0x0B0C10', '0x5E6AD2'],
  ['cyber_neon_3d', '0x050814', '0x00F5D4'],
  ['vox_explainer', '0xF5F0E1', '0xFACC15'],
  ['nelvo_warm_glow', '0x0F0C0A', '0xF59E0B'],
  ['strivio_fitness', '0x0A0A0A', '0xFF3B5C'],
  ['swiss_brutalist', '0xF8FAFC', '0xEF4444'],
  ['google_maps_flyover', '0x07121F', '0x38BDF8'],
  ['retro_terminal', '0x050B07', '0x22C55E'],
  ['luxury_gold_noir', '0x09090B', '0xD4AF37'],
  ['pastel_bento', '0xF8F7FF', '0xC4B5FD'],
  ['kinetic_bw', '0x000000', '0xFFFFFF'],
  ['aurora_mesh', '0x0B1020', '0xE879F9'],
];

function hasFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function main() {
  if (!hasFfmpeg()) {
    console.error('ffmpeg not found in PATH. Install ffmpeg to generate .webm style previews.');
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const [id, bg, accent] of PRESETS) {
    const outFile = path.join(OUT_DIR, `${id}.webm`);
    const filter = `color=c=${bg}:s=360x640:d=3:r=30,drawbox=x='mod(t*140,360)-60':y='260+80*sin(t*3)':w=120:h=120:color=${accent}@0.65:t=fill,boxblur=24:4`;
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', filter,
      '-c:v', 'libvpx-vp9', '-crf', '38', '-b:v', '0', '-an', '-t', '3',
      outFile,
    ]);
    console.log(`Generated ${path.relative(process.cwd(), outFile)}`);
  }
  console.log(`Done: ${PRESETS.length} style preview loops saved to ${OUT_DIR}`);
}

main();
