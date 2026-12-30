import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ComputerImagePayload, ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { parsePythonJsonOutput, runPythonEngine, verifyFreshArtifact } from './presentationEngineRunner.ts';
import type { VisualQaStatus } from './presentationRequirements.ts';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type RenderedSlide = { index: number; path: string; width: number; height: number };
type CompletedRender = { slides: RenderedSlide[]; pngHashes: Map<string, string> };
const completedRenders = new Map<string, CompletedRender>();

function isValidPngBuffer(buf: Buffer): boolean {
  if (buf.length < 24) return false;
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
  const ihdrWidth = buf.readUInt32BE(16);
  const ihdrHeight = buf.readUInt32BE(20);
  return ihdrWidth > 0 && ihdrHeight > 0;
}

function isRendererUnavailableError(msg: string): boolean {
  return /powerpoint|libreoffice|com\b|windows powerpoint com required|pywin32|win32com|not found|unavailable/i.test(msg);
}

export async function executePresentationRenderPreviews(
  args: Record<string, unknown>,
  approvedDirs: string[],
  opts: { allowAllUserDirs?: boolean; taskId?: string } = {},
  started = Date.now(),
): Promise<ComputerToolResult> {
  const toolName = 'presentation_render_previews';
  const rawPath = typeof args.filePath === 'string' ? args.filePath.trim() : '';
  if (!rawPath) {
    return {
      ok: false, status: 'error', toolName, source: 'local_fs', text: '',
      error: 'Missing required parameter "filePath".',
      raw: { visualQaStatus: 'FAILED' as VisualQaStatus },
      verified: false, durationMs: Date.now() - started,
    };
  }

  let resolvedRenderPath: string;
  try {
    resolvedRenderPath = validateApprovedPath(rawPath, approvedDirs, opts);
  } catch (err) {
    return {
      ok: false, status: 'blocked', toolName, source: 'local_fs', text: '',
      error: err instanceof Error ? err.message : 'Output preview file path is not allowed.',
      raw: { visualQaStatus: 'FAILED' as VisualQaStatus },
      verified: false, durationMs: Date.now() - started,
    };
  }

  const fresh = verifyFreshArtifact(opts.taskId, resolvedRenderPath);
  if (!fresh.ok) {
    return {
      ok: false, status: 'error', toolName, source: 'local_fs', text: '',
      error: fresh.error,
      raw: { visualQaStatus: 'FAILED' as VisualQaStatus },
      verified: false, durationMs: Date.now() - started,
    };
  }

  const width = typeof args.width === 'number' && args.width >= 640 && args.width <= 1920 ? Math.round(args.width) : 1280;
  const height = typeof args.height === 'number' && args.height >= 360 && args.height <= 1080 ? Math.round(args.height) : 720;
  let explicitOutDir: string | undefined;
  if (typeof args.outputDir === 'string' && args.outputDir.trim()) {
    try {
      explicitOutDir = validateApprovedPath(args.outputDir.trim(), approvedDirs, opts);
    } catch (err) {
      return {
        ok: false, status: 'blocked', toolName, source: 'local_fs', text: '',
        error: err instanceof Error ? err.message : 'Output preview directory is not allowed.',
        raw: { visualQaStatus: 'FAILED' as VisualQaStatus },
        verified: false, durationMs: Date.now() - started,
      };
    }
  }

  const cacheKey = fresh.proof
    ? JSON.stringify([opts.taskId, fresh.proof.executionId, fresh.proof.sha256, resolvedRenderPath, explicitOutDir ?? '__auto__', width, height])
    : undefined;
  const cachedRender = cacheKey ? completedRenders.get(cacheKey) : undefined;
  const cachedSlidesStillValid = cachedRender?.slides.length && cachedRender.slides.every((slide) => {
    try {
      const buffer = readFileSync(slide.path);
      return existsSync(slide.path) && isValidPngBuffer(buffer)
        && createHash('sha256').update(buffer).digest('hex') === cachedRender.pngHashes.get(slide.path);
    } catch { return false; }
  });

  let outDir: string;
  let parsed: {
    ok: boolean;
    slides: RenderedSlide[];
    isolatedPid?: number | null;
    isolatedPidExited?: boolean;
    error?: string;
  };
  if (cachedSlidesStillValid && cachedRender) {
    outDir = explicitOutDir ?? path.dirname(cachedRender.slides[0].path);
    parsed = { ok: true, slides: cachedRender.slides };
  } else {
    outDir = explicitOutDir ?? path.join(os.tmpdir(), `nexus-pres-previews-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    mkdirSync(outDir, { recursive: true });
    const run = await runPythonEngine(
      'render-previews',
      ['--file', resolvedRenderPath, '--output-dir', outDir, '--width', String(width), '--height', String(height)],
      90_000,
    );
    if (!run.ok) {
      const errText = `Preview rendering failed: ${run.stderr || run.stdout}`;
      const visualQaStatus: VisualQaStatus = isRendererUnavailableError(errText) ? 'SKIPPED' : 'FAILED';
      return {
        ok: false,
        status: 'error',
        toolName,
        source: 'local_fs',
        text: run.stdout,
        error: errText,
        raw: { visualQaStatus, pngCount: 0, expectedPngCount: fresh.proof?.createResult.slideCount ?? 0, error: errText },
        verified: false,
        durationMs: Date.now() - started,
      };
    }
    const parsedOut = parsePythonJsonOutput<{
      ok: boolean;
      slides: RenderedSlide[];
      isolatedPid?: number | null;
      isolatedPidExited?: boolean;
      error?: string;
    }>(run.stdout);
    if (!parsedOut.ok) {
      return {
        ok: false, status: 'error', toolName, source: 'local_fs', text: run.stdout,
        error: `Preview rendering returned invalid JSON: ${parsedOut.error}`,
        raw: { visualQaStatus: 'FAILED' as VisualQaStatus, pngCount: 0, expectedPngCount: fresh.proof?.createResult.slideCount ?? 0 },
        verified: false, durationMs: Date.now() - started,
      };
    }
    parsed = parsedOut.value;
  }
  if (!parsed.ok) {
    const errText = parsed.error ?? 'Preview rendering returned ok=false';
    const visualQaStatus: VisualQaStatus = isRendererUnavailableError(errText) ? 'SKIPPED' : 'FAILED';
    return {
      ok: false,
      status: 'error',
      toolName,
      source: 'local_fs',
      text: JSON.stringify(parsed),
      error: errText,
      raw: { ...parsed, visualQaStatus, pngCount: 0, expectedPngCount: fresh.proof?.createResult.slideCount ?? 0 },
      verified: false,
      durationMs: Date.now() - started,
    };
  }

  // Verify every exported PNG file physically exists, is non-empty, and has valid PNG header/dimensions
  const validSlides = (parsed.slides ?? []).filter((s) => {
    try {
      if (!existsSync(s.path) || !statSync(s.path).isFile() || statSync(s.path).size < 24) return false;
      return isValidPngBuffer(readFileSync(s.path));
    } catch {
      return false;
    }
  });
  if (cacheKey && validSlides.length > 0) {
    completedRenders.set(cacheKey, {
      slides: validSlides,
      pngHashes: new Map(validSlides.map((slide) => [slide.path, createHash('sha256').update(readFileSync(slide.path)).digest('hex')])),
    });
    while (completedRenders.size > 12) completedRenders.delete(completedRenders.keys().next().value as string);
  }
  const expectedTotalSlides = fresh.proof?.createResult.slideCount ?? parsed.slides.length;
  const requestedIndices = Array.isArray(args.slideIndices)
    ? new Set(args.slideIndices.filter((n): n is number => typeof n === 'number' && Number.isInteger(n)))
    : null;

  const selectedSlides = validSlides
    .filter((s) => (requestedIndices ? requestedIndices.has(s.index) : true))
    .slice(0, 6);
  const images: ComputerImagePayload[] = [];
  for (const s of selectedSlides) {
    const buf = readFileSync(s.path);
    images.push({ mimeType: 'image/png', data: buf.toString('base64') });
  }

  let visualQaStatus: VisualQaStatus = 'FAILED';
  if (validSlides.length === 0 || images.length === 0) {
    visualQaStatus = 'FAILED';
  } else if (validSlides.length < expectedTotalSlides || selectedSlides.length < expectedTotalSlides) {
    visualQaStatus = 'PARTIALLY_VERIFIED';
  } else {
    visualQaStatus = 'PASSED';
  }

  return {
    ok: validSlides.length > 0 && images.length > 0,
    status: visualQaStatus === 'PASSED' ? 'verified' : validSlides.length > 0 ? 'executed' : 'error',
    toolName,
    source: 'local_fs',
    text: JSON.stringify(
      {
        filePath: resolvedRenderPath,
        execution: fresh.proof,
        outputDir: outDir,
        visualQaStatus,
        pngCount: validSlides.length,
        expectedPngCount: expectedTotalSlides,
        totalSlides: parsed.slides.length,
        attachedSlideIndices: selectedSlides.map((s) => s.index),
        isolatedPowerPointPid: parsed.isolatedPid ?? null,
        isolatedPowerPointExited: parsed.isolatedPidExited ?? true,
        slides: validSlides,
        qaChecklist:
          'Automated check verified PNG existence, non-empty size, and completeness. Inspect attached images for overflow, overlap, font legibility, contrast, and empty areas.',
      },
      null,
      2,
    ),
    images,
    raw: {
      ...parsed,
      visualQaStatus,
      pngCount: validSlides.length,
      expectedPngCount: expectedTotalSlides,
      totalSlides: parsed.slides.length,
      attachedSlideIndices: selectedSlides.map((s) => s.index),
      execution: fresh.proof,
    },
    verified: visualQaStatus === 'PASSED',
    durationMs: Date.now() - started,
  };
}
