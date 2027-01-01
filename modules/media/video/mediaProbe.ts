import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ComputerImagePayload } from '../../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import { discoverVideoEnvironment } from './resolveDiscovery.ts';

const execFileAsync = promisify(execFile);

export interface MediaProbeResult {
  path: string;
  exists: boolean;
  sizeBytes: number;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  hasVideo: boolean;
  hasAudio: boolean;
  bitrate: number | null;
  error?: string;
}

export interface BlackSegment {
  start: number;
  end: number;
  duration: number;
}

export interface FreezeSegment {
  start: number;
  end: number;
  duration: number;
}

export interface SilenceSegment {
  start: number;
  end: number;
  duration: number;
}

export function parseBlackDetectOutput(stderr: string): BlackSegment[] {
  const segments: BlackSegment[] = [];
  for (const m of stderr.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)\s+black_duration:([\d.]+)/g)) {
    segments.push({ start: Number(m[1]), end: Number(m[2]), duration: Number(m[3]) });
  }
  return segments;
}

export function parseFreezeDetectOutput(stderr: string): FreezeSegment[] {
  const segments: FreezeSegment[] = [];
  let pendingStart: number | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = line.match(/freeze_start:\s*([\d.]+)/);
    if (startMatch) {
      pendingStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = line.match(/freeze_end:\s*([\d.]+)/);
    const durMatch = line.match(/freeze_duration:\s*([\d.]+)/);
    if (endMatch && pendingStart !== null) {
      const end = Number(endMatch[1]);
      const duration = durMatch ? Number(durMatch[1]) : Math.max(0, Number((end - pendingStart).toFixed(3)));
      segments.push({ start: pendingStart, end, duration });
      pendingStart = null;
    }
  }
  return segments;
}

export function parseSilenceDetectOutput(stderr: string): SilenceSegment[] {
  const segments: SilenceSegment[] = [];
  let pendingStart: number | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*([\d.]+)/);
    if (startMatch) {
      pendingStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = line.match(/silence_end:\s*([\d.]+)(?:\s*\|\s*silence_duration:\s*([\d.]+))?/);
    if (endMatch && pendingStart !== null) {
      const end = Number(endMatch[1]);
      const duration = endMatch[2] ? Number(endMatch[2]) : Math.max(0, Number((end - pendingStart).toFixed(3)));
      segments.push({ start: pendingStart, end, duration });
      pendingStart = null;
    }
  }
  return segments;
}

export interface VideoVerificationResult {
  verified: boolean;
  probe: MediaProbeResult;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
  isAllBlack: boolean;
  blackSegments: BlackSegment[];
  previewPaths: string[];
  previewImages: ComputerImagePayload[];
  issues: string[];
}

function parseFraction(raw?: string): number | null {
  if (!raw) return null;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) return Number((num / den).toFixed(3));
  }
  const single = Number(raw);
  return Number.isFinite(single) && single > 0 ? Number(single.toFixed(3)) : null;
}

export async function probeMediaFile(filePath: string, signal?: AbortSignal): Promise<MediaProbeResult> {
  const base: MediaProbeResult = {
    path: filePath,
    exists: false,
    sizeBytes: 0,
    durationSec: null,
    width: null,
    height: null,
    fps: null,
    videoCodec: null,
    audioCodec: null,
    hasVideo: false,
    hasAudio: false,
    bitrate: null,
  };
  if (!existsSync(filePath)) return { ...base, error: 'File does not exist.' };
  const st = statSync(filePath);
  if (!st.isFile() || st.size === 0) return { ...base, exists: st.isFile(), sizeBytes: st.size, error: 'File is empty.' };

  const envInfo = discoverVideoEnvironment();
  if (!envInfo.ffprobePath) {
    return { ...base, exists: true, sizeBytes: st.size, error: 'ffprobe not found on PATH.' };
  }

  try {
    killSwitch.assertAuthorized();
    const { stdout } = await execFileAsync(
      envInfo.ffprobePath,
      ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', filePath],
      { timeout: 15_000, signal },
    );
    const json = JSON.parse(stdout) as {
      format?: { duration?: string; bit_rate?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        r_frame_rate?: string;
        avg_frame_rate?: string;
      }>;
    };
    const streams = json.streams ?? [];
    const video = streams.find((s) => s.codec_type === 'video');
    const audio = streams.find((s) => s.codec_type === 'audio');
    const dur = json.format?.duration ? Number(json.format.duration) : null;
    const br = json.format?.bit_rate ? Number(json.format.bit_rate) : null;
    return {
      path: filePath,
      exists: true,
      sizeBytes: st.size,
      durationSec: dur && Number.isFinite(dur) ? Number(dur.toFixed(3)) : null,
      width: typeof video?.width === 'number' ? video.width : null,
      height: typeof video?.height === 'number' ? video.height : null,
      fps: parseFraction(video?.avg_frame_rate) ?? parseFraction(video?.r_frame_rate),
      videoCodec: video?.codec_name ?? null,
      audioCodec: audio?.codec_name ?? null,
      hasVideo: Boolean(video),
      hasAudio: Boolean(audio),
      bitrate: br && Number.isFinite(br) ? br : null,
    };
  } catch (err) {
    return { ...base, exists: true, sizeBytes: st.size, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function verifyRenderedVideo(opts: {
  filePath: string;
  expectedMinDurationSec?: number;
  expectedMaxDurationSec?: number;
  expectAudio?: boolean;
  previewDir?: string;
  signal?: AbortSignal;
}): Promise<VideoVerificationResult> {
  const probe = await probeMediaFile(opts.filePath, opts.signal);
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
  const issues: string[] = [];
  const blackSegments: BlackSegment[] = [];
  const previewPaths: string[] = [];
  const previewImages: ComputerImagePayload[] = [];

  const fileOk = probe.exists && probe.sizeBytes > 0 && !probe.error;
  checks.push({ name: 'file_playable', ok: fileOk, detail: fileOk ? `${probe.sizeBytes} bytes` : probe.error ?? 'Missing/empty file' });
  if (!fileOk) issues.push(probe.error ?? 'Rendered file missing or unreadable.');

  checks.push({ name: 'video_stream', ok: probe.hasVideo, detail: probe.hasVideo ? `${probe.width}x${probe.height} @ ${probe.fps ?? '?'}fps (${probe.videoCodec})` : 'No video stream found' });
  if (!probe.hasVideo) issues.push('Output file contains no video stream.');

  const expectAudio = opts.expectAudio !== false;
  if (expectAudio) {
    checks.push({ name: 'audio_stream', ok: probe.hasAudio, detail: probe.hasAudio ? `Audio codec: ${probe.audioCodec}` : 'Missing expected audio stream' });
    if (!probe.hasAudio) issues.push('Expected audio stream is missing.');
  }

  if (probe.durationSec !== null) {
    const minOk = opts.expectedMinDurationSec === undefined || probe.durationSec >= opts.expectedMinDurationSec;
    const maxOk = opts.expectedMaxDurationSec === undefined || probe.durationSec <= opts.expectedMaxDurationSec;
    const durOk = minOk && maxOk;
    checks.push({ name: 'duration', ok: durOk, detail: `${probe.durationSec}s` });
    if (!durOk) issues.push(`Duration ${probe.durationSec}s outside expected range [${opts.expectedMinDurationSec ?? 0}, ${opts.expectedMaxDurationSec ?? '∞'}].`);
  }

  let isAllBlack = false;
  const envInfo = discoverVideoEnvironment();
  if (fileOk && probe.hasVideo && envInfo.ffmpegPath) {
    try {
      killSwitch.assertAuthorized();
      const { stderr } = await execFileAsync(
        envInfo.ffmpegPath,
        ['-hide_banner', '-i', opts.filePath, '-vf', 'blackdetect=d=0.5:pix_th=0.10', '-an', '-f', 'null', '-'],
        { timeout: 30_000, signal: opts.signal, maxBuffer: 8 * 1024 * 1024 },
      );
      blackSegments.push(...parseBlackDetectOutput(stderr));
      const totalBlack = blackSegments.reduce((acc, s) => acc + s.duration, 0);
      if (probe.durationSec && probe.durationSec > 0 && totalBlack >= probe.durationSec * 0.85) {
        isAllBlack = true;
      }
      checks.push({
        name: 'black_frames',
        ok: !isAllBlack,
        detail: isAllBlack ? 'Video appears mostly or entirely black' : `${blackSegments.length} black segment(s) detected`,
      });
      if (isAllBlack) issues.push('Rendered video is predominantly black.');
    } catch (err) {
      checks.push({ name: 'black_frames', ok: false, detail: err instanceof Error ? err.message : String(err) });
      issues.push('Black frame detection failed.');
    }

    const outDir = opts.previewDir ?? path.join(path.dirname(opts.filePath), `.nexus-video-qa-${path.basename(opts.filePath, path.extname(opts.filePath))}`);
    mkdirSync(outDir, { recursive: true });
    const dur = probe.durationSec && probe.durationSec > 0 ? probe.durationSec : 1;
    const fractions = [0.1, 0.35, 0.65, 0.9];
    for (let i = 0; i < fractions.length; i++) {
      const ts = Math.max(0, Number((dur * fractions[i]).toFixed(2)));
      const framePath = path.join(outDir, `frame-${i + 1}.png`);
      try {
        await execFileAsync(
          envInfo.ffmpegPath,
          ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(ts), '-i', opts.filePath, '-frames:v', '1', framePath],
          { timeout: 15_000, signal: opts.signal },
        );
        if (existsSync(framePath) && statSync(framePath).size > 0) {
          previewPaths.push(framePath);
          previewImages.push({ mimeType: 'image/png', data: readFileSync(framePath).toString('base64') });
        }
      } catch {
        // skip individual frame error
      }
    }
  }

  return {
    verified: issues.length === 0 && checks.every((c) => c.ok),
    probe,
    checks,
    isAllBlack,
    blackSegments,
    previewPaths,
    previewImages,
    issues,
  };
}
