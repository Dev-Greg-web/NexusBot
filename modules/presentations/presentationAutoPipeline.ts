import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import { parsePythonJsonOutput, runPythonEngine, type PresentationArtifactProof } from './presentationEngineRunner.ts';
import { executePresentationRenderPreviews } from './presentationPreviewService.ts';
import type { PresentationRequirementsContract } from './presentationRequirements.ts';
import type { PresentationInspectResult } from './presentationTypes.ts';

export interface PostCreatePipelineResult {
  inspectOk: boolean;
  inspectResult: ComputerToolResult;
  renderResult: ComputerToolResult;
  effectsSaved?: { transitionsCount: number; animationsCount: number };
}

/**
 * Runs deterministic post-create verification (inspect + first preview batch)
 * inside one backend tool call so weak/fallback LLMs do not lose workflow phase.
 */
export async function runPostCreatePipeline(opts: {
  filePath: string;
  approvedDirs: string[];
  toolOpts: { allowAllUserDirs?: boolean; taskId?: string; requirements?: PresentationRequirementsContract };
  requirements?: PresentationRequirementsContract;
  proof: PresentationArtifactProof;
  startedAtMs: number;
}): Promise<PostCreatePipelineResult> {
  const { filePath, approvedDirs, toolOpts, requirements, proof, startedAtMs } = opts;

  const inspectRun = await runPythonEngine('inspect', ['--file', filePath], 30_000);
  let inspectResult: ComputerToolResult;
  let inspectOk = false;
  let effectsSaved: { transitionsCount: number; animationsCount: number } | undefined;

  if (!inspectRun.ok) {
    inspectResult = {
      ok: false, status: 'error', toolName: 'presentation_inspect', source: 'local_fs',
      text: inspectRun.stdout, error: `Presentation inspection failed: ${inspectRun.stderr || inspectRun.stdout}`,
      verified: false, durationMs: Date.now() - startedAtMs,
    };
  } else {
    const parsed = parsePythonJsonOutput<PresentationInspectResult>(inspectRun.stdout);
    if (!parsed.ok) {
      inspectResult = {
        ok: false, status: 'error', toolName: 'presentation_inspect', source: 'local_fs',
        text: inspectRun.stdout, error: `Presentation inspection returned invalid JSON: ${parsed.error}`,
        verified: false, durationMs: Date.now() - startedAtMs,
      };
    } else {
      const inspected = parsed.value;
      const ooxmlValid = Boolean(inspected.valid) && inspected.issues.filter((i) => i.severity === 'error').length === 0;
      const slideCountMatched = requirements?.requestedSlideCount === undefined
        ? inspected.slideCount > 0
        : inspected.slideCount === requirements.requestedSlideCount;
      inspectOk = ooxmlValid && slideCountMatched;
      if (inspected.effectsSaved && typeof inspected.effectsSaved === 'object') {
        effectsSaved = inspected.effectsSaved as { transitionsCount: number; animationsCount: number };
      }
      inspectResult = {
        ok: inspectOk, status: inspectOk ? 'verified' : 'error', toolName: 'presentation_inspect', source: 'local_fs',
        text: JSON.stringify({ ...inspected, ooxmlValid, slideCountMatched, requestedSlideCount: requirements?.requestedSlideCount }, null, 2),
        raw: { ...inspected, ooxmlValid, slideCountMatched, requestedSlideCount: requirements?.requestedSlideCount, execution: proof },
        error: !ooxmlValid
          ? `Visual/structural QA found ${inspected.issues.length} issue(s). Fix and rebuild before declaring COMPLETED.`
          : !slideCountMatched
            ? `Slide count mismatch: requested exactly ${requirements?.requestedSlideCount} slides, but PPTX contains ${inspected.slideCount}.`
            : undefined,
        verified: inspectOk, durationMs: Date.now() - startedAtMs,
      };
    }
  }

  let renderResult: ComputerToolResult;
  if (!inspectOk) {
    renderResult = {
      ok: false, status: 'error', toolName: 'presentation_render_previews', source: 'local_fs',
      text: '', error: 'Preview rendering skipped because presentation_inspect did not pass.',
      raw: { visualQaStatus: 'SKIPPED' }, verified: false, durationMs: Date.now() - startedAtMs,
    };
  } else {
    renderResult = await executePresentationRenderPreviews({ filePath }, approvedDirs, toolOpts, startedAtMs);
  }

  return { inspectOk, inspectResult, renderResult, effectsSaved };
}
