import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { validateToolArgs } from '../computer-use/toolSchemaValidator.ts';
import {
  beginPresentationCreateAttempt,
  clearTaskArtifacts,
  formatContentQaError,
  getTaskPresentationRequirements,
  parsePythonJsonOutput,
  recordTaskArtifact,
  runPythonEngine,
  verifyFreshArtifact,
  type PresentationArtifactProof,
} from './presentationEngineRunner.ts';
import { normalizePresentationArgs } from './presentationNormalizer.ts';
import { resolvePalette, validatePresentationSpec } from './presentationPlanner.ts';
import { runPostCreatePipeline } from './presentationAutoPipeline.ts';
import { executePresentationRenderPreviews } from './presentationPreviewService.ts';
import {
  hashPresentationPayload,
  hasRepairableQaErrors,
  MAX_QA_REPAIR_ATTEMPTS,
  QA_REPAIR_TIME_BUDGET_MS,
  repairSpecFromContentQaIssues,
} from './presentationQaRepair.ts';
import { repairSpecForQualityGate } from './presentationQualityGate.ts';
import type { PresentationRequirementsContract } from './presentationRequirements.ts';
import { PRESENTATION_TOOLS } from './presentationTools.ts';
import type { PresentationInspectResult, PresentationSpec } from './presentationTypes.ts';

export { beginPresentationCreateAttempt };

export async function executePresentationTool(
  toolName: string,
  args: Record<string, unknown>,
  approvedDirs: string[],
  opts: {
    allowAllUserDirs?: boolean;
    taskId?: string;
    requirements?: PresentationRequirementsContract;
  } = {},
): Promise<ComputerToolResult> {
  const started = Date.now();
  const requirements = opts.requirements ?? getTaskPresentationRequirements(opts.taskId);
  let effectiveArgs = args;
  let normalizationWarnings: string[] = [];

  if (toolName === 'presentation_create') {
    clearTaskArtifacts(opts.taskId);
    const normalized = normalizePresentationArgs(args);
    effectiveArgs = normalized.args;
    normalizationWarnings = normalized.warnings;
  }

  const declaredTool = PRESENTATION_TOOLS.find((tool) => tool.name === toolName);
  if (declaredTool) {
    const schemaCheck = validateToolArgs(declaredTool.inputSchema, effectiveArgs);
    if (!schemaCheck.valid) {
      return {
        ok: false, status: 'error', toolName, source: 'local_fs', text: '',
        error: `Presentation tool argument validation failed: ${schemaCheck.errors.join(' ')}`,
        verified: false, durationMs: Date.now() - started,
      };
    }
  }

  if (toolName === 'presentation_render_previews') {
    return executePresentationRenderPreviews(effectiveArgs, approvedDirs, opts, started);
  }

  if (toolName === 'presentation_create') {
    const rawOut = typeof effectiveArgs.outputPath === 'string' ? effectiveArgs.outputPath.trim() : '';
    if (!rawOut) {
      return { ok: false, status: 'error', toolName, source: 'local_fs', text: '', error: 'Missing required parameter "outputPath".', verified: false, durationMs: Date.now() - started };
    }
    const outputPath = rawOut.toLowerCase().endsWith('.pptx') ? rawOut : `${rawOut}.pptx`;
    let resolvedOutputPath: string;
    try {
      resolvedOutputPath = validateApprovedPath(outputPath, approvedDirs, opts);
    } catch (err) {
      return { ok: false, status: 'blocked', toolName, source: 'local_fs', text: '', error: err instanceof Error ? err.message : 'Output path is not allowed.', verified: false, durationMs: Date.now() - started };
    }

    const rawSpec = effectiveArgs.spec;
    if (!rawSpec || typeof rawSpec !== 'object') {
      return { ok: false, status: 'error', toolName, source: 'local_fs', text: '', error: 'Missing required object parameter "spec".', verified: false, durationMs: Date.now() - started };
    }

    const validation = validatePresentationSpec(rawSpec as PresentationSpec, requirements);
    if (!validation.valid) {
      return {
        ok: false, status: 'error', toolName, source: 'local_fs', text: '',
        error: `Presentation spec validation failed:\n- ${validation.errors.join('\n- ')}`,
        verified: false, durationMs: Date.now() - started,
      };
    }

    const palette = resolvePalette(validation.sanitizedSpec);
    const qualityRepair = repairSpecForQualityGate(validation.sanitizedSpec, palette, 2);
    if (qualityRepair.regressed) {
      return {
        ok: false, status: 'error', toolName, source: 'local_fs', text: '',
        error: `Presentation Quality Gate repair regressed:\n- ${qualityRepair.newErrors.map((e) => e.message).join('\n- ')}`,
        verified: false, durationMs: Date.now() - started,
      };
    }
    const applyEffects = effectiveArgs.applyEffects !== false && qualityRepair.spec.effects?.enabled !== false;
    const payload = {
      ...qualityRepair.spec,
      palette,
      effects: {
        ...(qualityRepair.spec.effects ?? { transition: 'fade', entranceAnimations: 'subtle' }),
        enabled: applyEffects,
      },
    };

    const tmpSpecPath = path.join(os.tmpdir(), `nexus-pres-spec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.json`);
    const candidatePath = path.join(path.dirname(resolvedOutputPath), `.${path.basename(resolvedOutputPath)}.nexus-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.tmp.pptx`);
    const executionId = randomUUID();
    const startedAt = new Date().toISOString();

    try {
      mkdirSync(path.dirname(resolvedOutputPath), { recursive: true });
      let currentPayload: Record<string, unknown> = payload;
      const seenSpecHashes = new Set<string>([hashPresentationPayload(currentPayload)]);
      const postQaRepairs: string[] = [];
      let run = { ok: false, stdout: '', stderr: '' };
      let qaResult: PresentationInspectResult | null = null;
      const repairDeadline = Date.now() + QA_REPAIR_TIME_BUDGET_MS;

      for (let qaAttempt = 0; qaAttempt <= MAX_QA_REPAIR_ATTEMPTS; qaAttempt++) {
        const slides = Array.isArray(currentPayload.slides) ? currentPayload.slides as Record<string, unknown>[] : [];
        for (let si = 0; si < slides.length; si++) {
          const slideObj = slides[si];
          const rawImg = slideObj?.imagePath;
          const imgPath = typeof rawImg === 'string' ? rawImg.trim() : '';
          if (!imgPath) continue;
          try {
            slides[si] = { ...slides[si], imagePath: validateApprovedPath(imgPath, approvedDirs, opts) };
          } catch (err) {
            return {
              ok: false, status: 'blocked', toolName, source: 'local_fs', text: '',
              error: `Slide ${si + 1} imagePath denied: ${err instanceof Error ? err.message : 'Path not allowed.'}`,
              verified: false, durationMs: Date.now() - started,
            };
          }
        }
        writeFileSync(tmpSpecPath, JSON.stringify(currentPayload, null, 2), 'utf8');
        try { rmSync(candidatePath, { force: true }); } catch { /* ignore */ }
        run = await runPythonEngine(
          'build',
          ['--spec', tmpSpecPath, '--output', candidatePath],
          120_000,
          approvedDirs.length > 0 ? { NEXUS_APPROVED_DIRS: JSON.stringify(approvedDirs) } : undefined,
        );
        if (!run.ok) {
          return { ok: false, status: 'error', toolName, source: 'local_fs', text: run.stdout, error: `Presentation engine build failed: ${run.stderr || run.stdout}`, verified: false, durationMs: Date.now() - started };
        }
        if (!existsSync(candidatePath)) {
          return { ok: false, status: 'error', toolName, source: 'local_fs', text: run.stdout, error: 'Presentation engine returned success but did not create a new PPTX artifact.', verified: false, durationMs: Date.now() - started };
        }
        const contentQa = await runPythonEngine('inspect', ['--file', candidatePath, '--expected-spec', tmpSpecPath], 30_000);
        if (!contentQa.ok) {
          return { ok: false, status: 'error', toolName, source: 'local_fs', text: contentQa.stdout, error: `Generated PPTX failed content QA: ${contentQa.stderr || contentQa.stdout}`, verified: false, durationMs: Date.now() - started };
        }
        const parsedQa = parsePythonJsonOutput<PresentationInspectResult>(contentQa.stdout);
        if (!parsedQa.ok) {
          return { ok: false, status: 'error', toolName, source: 'local_fs', text: contentQa.stdout, error: `Generated PPTX failed content QA (invalid JSON): ${parsedQa.error}`, verified: false, durationMs: Date.now() - started };
        }
        const nextQa = parsedQa.value;
        if (nextQa.valid) {
          qaResult = nextQa;
          break;
        }
        // Check regression against previous attempt before continuing
        const prevErrors = qaResult ? qaResult.issues.filter((i) => i.severity === 'error').length : Infinity;
        const nextErrors = nextQa.issues.filter((i) => i.severity === 'error').length;
        qaResult = nextQa;
        if (nextErrors > prevErrors) break;
        if (qaAttempt >= MAX_QA_REPAIR_ATTEMPTS || !hasRepairableQaErrors(nextQa) || Date.now() > repairDeadline) break;
        const repaired = repairSpecFromContentQaIssues(currentPayload, nextQa, qaAttempt + 1);
        if (!repaired.changed || seenSpecHashes.has(repaired.hash)) break;
        seenSpecHashes.add(repaired.hash);
        currentPayload = repaired.payload;
        postQaRepairs.push(...repaired.repairsApplied);
      }
      if (!qaResult || !qaResult.valid) {
        const note = postQaRepairs.length > 0 ? `\nPost-QA auto-repairs attempted (${postQaRepairs.length}), but issues remain.` : '';
        return {
          ok: false, status: 'error', toolName, source: 'local_fs',
          text: JSON.stringify(qaResult ?? {}, null, 2),
          error: `${qaResult ? formatContentQaError(qaResult) : 'Content QA failed.'}${note}`,
          verified: false, durationMs: Date.now() - started,
        };
      }
      if (requirements?.requestedSlideCount !== undefined && qaResult.slideCount !== requirements.requestedSlideCount) {
        return {
          ok: false, status: 'error', toolName, source: 'local_fs', text: JSON.stringify(qaResult, null, 2),
          error: `Slide count mismatch after build: requested exactly ${requirements.requestedSlideCount} slides, but generated PPTX has ${qaResult.slideCount}. Target file was not replaced.`,
          raw: { slideCount: qaResult.slideCount, requestedSlideCount: requirements.requestedSlideCount, slideCountMatched: false },
          verified: false, durationMs: Date.now() - started,
        };
      }

      renameSync(candidatePath, resolvedOutputPath);
      const artifactStat = statSync(resolvedOutputPath);
      const sha256 = createHash('sha256').update(readFileSync(resolvedOutputPath)).digest('hex');
      const proof: PresentationArtifactProof = {
        taskId: opts.taskId ?? '', executionId, outputPath: resolvedOutputPath, startedAt,
        createdAt: artifactStat.mtime.toISOString(), sha256,
        createResult: { ok: true, slideCount: qaResult.slideCount, contentQa: 'passed' },
      };
      if (opts.taskId) recordTaskArtifact(opts.taskId, resolvedOutputPath, proof);

      const auto = await runPostCreatePipeline({
        filePath: resolvedOutputPath, approvedDirs, toolOpts: opts, requirements, proof, startedAtMs: started,
      });
      let parsed: Record<string, unknown> = {};
      try { parsed = JSON.parse(run.stdout) as Record<string, unknown>; } catch { parsed = { raw: run.stdout }; }
      parsed.outputPath = resolvedOutputPath;
      const qualityWarnings = [
        ...qualityRepair.repairsApplied.map((r) => `Quality Gate auto-repair: ${r}`),
        ...postQaRepairs.map((r) => `Post-QA auto-repair: ${r}`),
        ...qualityRepair.after.warnings.map((w) => `[${w.code}] ${w.message}`),
      ];
      const allWarnings = [...normalizationWarnings, ...validation.warnings, ...qualityWarnings];
      const warnText = allWarnings.length > 0 ? `\nWarnings:\n- ${allWarnings.join('\n- ')}` : '';
      const renderRaw = auto.renderResult.raw && typeof auto.renderResult.raw === 'object'
        ? (auto.renderResult.raw as Record<string, unknown>) : {};
      const attachedCount = Array.isArray(renderRaw.attachedSlideIndices) ? renderRaw.attachedSlideIndices.length : 0;
      const nextStep = auto.inspectOk
        ? (attachedCount < qaResult.slideCount && auto.renderResult.images?.length
            ? `Auto-pipeline finished create + inspect + preview batch 1 (${attachedCount}/${qaResult.slideCount}). Call presentation_render_previews for remaining slides only if you can review images; do NOT call presentation_create again.`
            : 'Auto-pipeline completed create + inspect + previews in one step. Do NOT call presentation_create again — write the final summary now.')
        : 'presentation_inspect reported issues after create; review the details below.';
      return {
        ok: true, status: auto.inspectOk ? 'verified' : 'executed', toolName, source: 'local_fs',
        text:
          `Presentation built at "${resolvedOutputPath}" (${qaResult.slideCount} slides, ${validation.distinctLayouts.length} distinct layouts: ${validation.distinctLayouts.join(', ')}).\n` +
          `Execution proof: taskId=${opts.taskId ?? '(direct call)'}, executionId=${executionId}, startedAt=${startedAt}, createdAt=${artifactStat.mtime.toISOString()}, sha256=${sha256}.\n` +
          `Engine result: ${JSON.stringify(parsed)}\nContent QA: PASSED (${qaResult.slideCount} slides). Structural inspect: ${auto.inspectOk ? 'PASSED' : 'FAILED'}.` +
          `${auto.renderResult.error ? `\nPreview note: ${auto.renderResult.error}` : ''}${warnText}\nNEXT STEP: ${nextStep}`,
        raw: {
          ...parsed, slideCount: qaResult.slideCount, ooxmlValid: auto.inspectOk,
          effectsSaved: auto.effectsSaved, execution: proof,
          autoPipeline: { inspectResult: auto.inspectResult, renderResult: auto.renderResult },
        },
        images: auto.renderResult.images,
        verified: auto.inspectOk, durationMs: Date.now() - started,
      };
    } finally {
      try { rmSync(tmpSpecPath, { force: true }); } catch { /* ignore */ }
      try { rmSync(candidatePath, { force: true }); } catch { /* ignore */ }
    }
  }

  if (toolName === 'presentation_inspect') {
    const rawPath = typeof args.filePath === 'string' ? args.filePath.trim() : '';
    if (!rawPath) {
      return { ok: false, status: 'error', toolName, source: 'local_fs', text: '', error: 'Missing required parameter "filePath".', verified: false, durationMs: Date.now() - started };
    }
    let resolvedFilePath: string;
    try {
      resolvedFilePath = validateApprovedPath(rawPath, approvedDirs, opts);
    } catch (err) {
      return { ok: false, status: 'blocked', toolName, source: 'local_fs', text: '', error: err instanceof Error ? err.message : 'File path is not allowed.', verified: false, durationMs: Date.now() - started };
    }
    const fresh = verifyFreshArtifact(opts.taskId, resolvedFilePath);
    if (!fresh.ok) return { ok: false, status: 'error', toolName, source: 'local_fs', text: '', error: fresh.error, verified: false, durationMs: Date.now() - started };
    const run = await runPythonEngine('inspect', ['--file', resolvedFilePath], 30_000);
    if (!run.ok) {
      return { ok: false, status: 'error', toolName, source: 'local_fs', text: run.stdout, error: `Presentation inspection failed: ${run.stderr || run.stdout}`, verified: false, durationMs: Date.now() - started };
    }
    const parsedInspect = parsePythonJsonOutput<PresentationInspectResult>(run.stdout);
    if (!parsedInspect.ok) {
      return { ok: false, status: 'error', toolName, source: 'local_fs', text: run.stdout, error: `Presentation inspection returned invalid JSON: ${parsedInspect.error}`, verified: false, durationMs: Date.now() - started };
    }
    const inspected = parsedInspect.value;
    const ooxmlValid = Boolean(inspected.valid) && inspected.issues.filter((i) => i.severity === 'error').length === 0;
    const slideCountMatched =
      requirements?.requestedSlideCount === undefined
        ? inspected.slideCount > 0
        : inspected.slideCount === requirements.requestedSlideCount;
    const criticalOk = ooxmlValid && slideCountMatched;
    return {
      ok: criticalOk,
      status: criticalOk ? 'verified' : 'error',
      toolName, source: 'local_fs',
      text: JSON.stringify({ ...inspected, ooxmlValid, slideCountMatched, requestedSlideCount: requirements?.requestedSlideCount }, null, 2),
      raw: { ...inspected, ooxmlValid, slideCountMatched, requestedSlideCount: requirements?.requestedSlideCount, execution: fresh.proof },
      error: !ooxmlValid
        ? `Visual/structural QA found ${inspected.issues.length} issue(s). Fix and rebuild before declaring COMPLETED.`
        : !slideCountMatched
          ? `Slide count mismatch: requested exactly ${requirements?.requestedSlideCount} slides, but PPTX contains ${inspected.slideCount}.`
          : undefined,
      verified: criticalOk, durationMs: Date.now() - started,
    };
  }

  return { ok: false, status: 'error', toolName, source: 'local_fs', text: '', error: `Unknown presentation tool: ${toolName}`, verified: false, durationMs: Date.now() - started };
}
