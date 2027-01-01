import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProcessAsync } from '../../shared/runtime/asyncExec.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { discoverVideoEnvironment } from '../media/video/resolveDiscovery.ts';

export const MUSIC_FADE_OUT_SEC = 0.8;
export const SFX_DUCK_DB = -8;

export interface MusicMixArgsInput {
  videoPath: string;
  musicPath: string;
  sfxWavPath?: string | null;
  outputPath: string;
  durationSec: number;
}

export function getDefaultMusicApprovedDirs(extraDirs: string[] = []): string[] {
  return [
    path.resolve(process.cwd(), 'data'),
    path.resolve(os.tmpdir()),
    ...extraDirs.map((d) => path.resolve(d)),
  ];
}

export function validateMusicPath(musicPath: string, approvedDirs?: string[]): string {
  const safe = validateApprovedPath(musicPath, approvedDirs ?? getDefaultMusicApprovedDirs());
  const ext = path.extname(safe).toLowerCase();
  if (ext !== '.mp3' && ext !== '.wav' && ext !== '.m4a') {
    throw new Error(`Unsupported music format "${ext}". Use .mp3, .wav, or .m4a.`);
  }
  return safe;
}

export function buildMusicMixArgs(input: MusicMixArgsInput): string[] {
  const safeDur = Math.max(0.5, input.durationSec);
  const fadeStart = Math.max(0, Number((safeDur - MUSIC_FADE_OUT_SEC).toFixed(3)));
  const durStr = safeDur.toFixed(3);
  const fadeFilter = `atrim=0:${durStr},asetpts=PTS-STARTPTS,afade=t=out:st=${fadeStart.toFixed(3)}:d=${MUSIC_FADE_OUT_SEC}`;

  if (input.sfxWavPath) {
    const filterComplex = `[1:a]${fadeFilter},volume=1.0[mus];[2:a]volume=${SFX_DUCK_DB}dB,atrim=0:${durStr}[sfx];[mus][sfx]amix=inputs=2:duration=first:dropout_transition=0[aout]`;
    return [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', input.videoPath,
      '-i', input.musicPath,
      '-i', input.sfxWavPath,
      '-filter_complex', filterComplex,
      '-map', '0:v:0',
      '-map', '[aout]',
      '-c:v', 'copy',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-movflags', '+faststart',
      '-t', durStr,
      input.outputPath,
    ];
  }

  return [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', input.videoPath,
    '-i', input.musicPath,
    '-af', fadeFilter,
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-movflags', '+faststart',
    '-t', durStr,
    input.outputPath,
  ];
}

export async function mixVideoWithMusicAndSfx(
  input: MusicMixArgsInput,
  opts?: { approvedDirs?: string[]; signal?: AbortSignal },
): Promise<{ ok: boolean; error?: string }> {
  killSwitch.assertAuthorized();
  const safeMusic = validateMusicPath(input.musicPath, opts?.approvedDirs);
  if (!fs.existsSync(safeMusic)) {
    return { ok: false, error: `Plik muzyczny nie istnieje: ${path.basename(safeMusic)}` };
  }
  const env = discoverVideoEnvironment();
  const ffmpegBin = env.ffmpegPath ?? 'ffmpeg';
  fs.mkdirSync(path.dirname(input.outputPath), { recursive: true });
  const args = buildMusicMixArgs({ ...input, musicPath: safeMusic });
  const res = await runProcessAsync(ffmpegBin, args, { timeoutMs: 120_000, signal: opts?.signal });
  if (!res.ok || !fs.existsSync(input.outputPath)) {
    return { ok: false, error: res.stderr || `FFmpeg music mix exited with code ${res.code}` };
  }
  return { ok: true };
}
