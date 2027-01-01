import { runProcessAsync } from '../../shared/runtime/asyncExec.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import {
  parseFreezeDetectOutput,
  parseSilenceDetectOutput,
  verifyRenderedVideo,
  type BlackSegment,
  type FreezeSegment,
  type MediaProbeResult,
  type SilenceSegment,
  type VideoVerificationResult,
} from '../media/video/mediaProbe.ts';
import { discoverVideoEnvironment } from '../media/video/resolveDiscovery.ts';

export const DURATION_TOLERANCE_SEC = 0.35;
export const FPS_TOLERANCE = 0.5;
export const FREEZE_FILTER = 'freezedetect=n=0.003:d=1.5';
export const SILENCE_FILTER = 'silencedetect=n=-40dB:d=1.0';

export interface QualityReport {
  passed: boolean;
  issues: string[];
  warnings: string[];
  blackSegments: BlackSegment[];
  freezeSegments: FreezeSegment[];
  silenceSegments: SilenceSegment[];
  probe: MediaProbeResult;
  verification?: VideoVerificationResult;
}

export interface VideoQualityGateOptions {
  filePath: string;
  expectedWidth: number;
  expectedHeight: number;
  expectedFps: number;
  expectedDurationSec: number;
  expectAudio: boolean;
  previewDir?: string;
  signal?: AbortSignal;
  deps?: {
    verifyVideo?: typeof verifyRenderedVideo;
    ffmpegPath?: string | null;
    runFfmpeg?: (
      args: string[],
      signal?: AbortSignal,
    ) => Promise<{ ok: boolean; stdout: string; stderr: string; code: number | null }>;
  };
}

function sumDuration(segments: Array<{ duration: number }>): number {
  return Number(segments.reduce((acc, s) => acc + Math.max(0, s.duration), 0).toFixed(3));
}

export async function runVideoQualityGate(opts: VideoQualityGateOptions): Promise<QualityReport> {
  killSwitch.assertAuthorized();

  const verifyVideo = opts.deps?.verifyVideo ?? verifyRenderedVideo;
  const minDur = Math.max(0, Number((opts.expectedDurationSec - DURATION_TOLERANCE_SEC).toFixed(3)));
  const maxDur = Number((opts.expectedDurationSec + DURATION_TOLERANCE_SEC).toFixed(3));

  const verification = await verifyVideo({
    filePath: opts.filePath,
    expectedMinDurationSec: minDur,
    expectedMaxDurationSec: maxDur,
    expectAudio: opts.expectAudio,
    previewDir: opts.previewDir,
    signal: opts.signal,
  });

  const probe = verification.probe;
  const issues: string[] = [...verification.issues];
  const warnings: string[] = [];
  const blackSegments: BlackSegment[] = [...verification.blackSegments];
  const freezeSegments: FreezeSegment[] = [];
  const silenceSegments: SilenceSegment[] = [];

  if (!probe.exists || probe.sizeBytes <= 0 || !probe.hasVideo) {
    if (issues.length === 0) {
      issues.push(probe.error ?? 'Missing or unreadable video stream.');
    }
    return {
      passed: false,
      issues,
      warnings,
      blackSegments,
      freezeSegments,
      silenceSegments,
      probe,
      verification,
    };
  }

  // Hard resolution check
  if (probe.width !== opts.expectedWidth || probe.height !== opts.expectedHeight) {
    issues.push(
      `Unexpected resolution: ${probe.width}x${probe.height} (expected ${opts.expectedWidth}x${opts.expectedHeight}).`,
    );
  }

  // Hard FPS check
  if (probe.fps === null || Math.abs(probe.fps - opts.expectedFps) > FPS_TOLERANCE) {
    issues.push(`Unexpected FPS: ${probe.fps ?? 'unknown'} (expected ${opts.expectedFps} ±${FPS_TOLERANCE}).`);
  }

  // Hard duration check (±0.35s)
  if (probe.durationSec === null) {
    issues.push('Could not determine video duration.');
  } else if (probe.durationSec < minDur || probe.durationSec > maxDur) {
    const alreadyReported = issues.some((msg) => /duration/i.test(msg));
    if (!alreadyReported) {
      issues.push(
        `Duration ${probe.durationSec}s outside expected range [${minDur}s, ${maxDur}s].`,
      );
    }
  }

  // Report non-fatal black segments as warnings
  if (!verification.isAllBlack && blackSegments.length > 0) {
    warnings.push(`Detected ${blackSegments.length} black segment(s) (${sumDuration(blackSegments)}s total).`);
  }

  const ffmpegBin =
    opts.deps?.ffmpegPath !== undefined ? opts.deps.ffmpegPath : discoverVideoEnvironment().ffmpegPath;

  const execFfmpeg =
    opts.deps?.runFfmpeg ??
    ((args: string[], signal?: AbortSignal) => {
      if (!ffmpegBin) {
        return Promise.resolve({ ok: false, stdout: '', stderr: 'ffmpeg not found', code: null });
      }
      return runProcessAsync(ffmpegBin, args, {
        timeoutMs: 30_000,
        maxOutputBytes: 8 * 1024 * 1024,
        signal,
      });
    });

  if (ffmpegBin || opts.deps?.runFfmpeg) {
    // 1. Freeze frame detection (freezedetect=n=0.003:d=1.5)
    killSwitch.assertAuthorized();
    const freezeRes = await execFfmpeg(
      ['-hide_banner', '-i', opts.filePath, '-vf', FREEZE_FILTER, '-an', '-f', 'null', '-'],
      opts.signal,
    );
    if (freezeRes.ok || freezeRes.stderr.includes('freeze_')) {
      freezeSegments.push(...parseFreezeDetectOutput(freezeRes.stderr));
      if (freezeSegments.length > 0) {
        const totalFreeze = sumDuration(freezeSegments);
        const refDur = probe.durationSec && probe.durationSec > 0 ? probe.durationSec : opts.expectedDurationSec;
        if (totalFreeze >= refDur * 0.5) {
          issues.push(
            `Frozen/static frames dominate video (${totalFreeze}s / ${refDur}s across ${freezeSegments.length} segment(s)).`,
          );
        } else {
          warnings.push(
            `Detected ${freezeSegments.length} frozen segment(s) (${totalFreeze}s total).`,
          );
        }
      }
    } else {
      warnings.push(`freezedetect skipped or failed: ${freezeRes.stderr.slice(0, 160)}`);
    }

    // 2. Silence detection (silencedetect=n=-40dB:d=1.0) when audio is expected
    if (opts.expectAudio && probe.hasAudio) {
      killSwitch.assertAuthorized();
      const silenceRes = await execFfmpeg(
        ['-hide_banner', '-i', opts.filePath, '-af', SILENCE_FILTER, '-vn', '-f', 'null', '-'],
        opts.signal,
      );
      if (silenceRes.ok || silenceRes.stderr.includes('silence_')) {
        silenceSegments.push(...parseSilenceDetectOutput(silenceRes.stderr));
        if (silenceSegments.length > 0) {
          const totalSilence = sumDuration(silenceSegments);
          const refDur = probe.durationSec && probe.durationSec > 0 ? probe.durationSec : opts.expectedDurationSec;
          if (totalSilence >= refDur * 0.9) {
            issues.push(
              `Audio track is predominantly silent (${totalSilence}s / ${refDur}s).`,
            );
          } else {
            warnings.push(
              `Detected ${silenceSegments.length} silent segment(s) (${totalSilence}s total).`,
            );
          }
        }
      } else {
        warnings.push(`silencedetect skipped or failed: ${silenceRes.stderr.slice(0, 160)}`);
      }
    }
  } else {
    warnings.push('ffmpeg not available — freezedetect/silencedetect skipped.');
  }

  return {
    passed: issues.length === 0,
    issues,
    warnings,
    blackSegments,
    freezeSegments,
    silenceSegments,
    probe,
    verification,
  };
}
