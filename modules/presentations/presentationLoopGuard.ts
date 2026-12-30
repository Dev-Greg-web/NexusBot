import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import type { ToolStepPayload } from '../tools/toolRunner.ts';
import {
  evaluateFinalAcceptance,
  type QualityIssue,
} from './presentationQualityGate.ts';
import {
  formatVisualQaStatusNote,
  type PresentationRequirementsContract,
  type PresentationVerificationReport,
  type VisualQaStatus,
} from './presentationRequirements.ts';

export type PresentationPhase = 'idle' | 'inspect' | 'render' | 'visual_review';

export interface PresentationLoopState {
  phase: PresentationPhase;
  outputPath: string;
  inspectedValid: boolean;
  ooxmlValid: boolean;
  contentQaPassed: boolean;
  actualSlideCount: number;
  effectsSaved?: { transitionsCount: number; animationsCount: number };
  visualQaStatus: VisualQaStatus;
  visualReviewImageDelivered: boolean;
  pngCount: number;
  expectedPngCount: number;
  renderedSlides: Set<number>;
  repairCount: number;
  slideCountRepairCount: number;
  failedCreatePayload?: string;
  lastCreateError?: string;
  slideCountRepairHint?: string;
  qualityGateErrors?: QualityIssue[];
  repairFailed?: boolean;
  repairRegressed?: boolean;
}

export function createPresentationLoopState(): PresentationLoopState {
  return {
    phase: 'idle',
    outputPath: '',
    inspectedValid: false,
    ooxmlValid: false,
    contentQaPassed: false,
    actualSlideCount: 0,
    visualQaStatus: 'NOT_RUN',
    visualReviewImageDelivered: false,
    pngCount: 0,
    expectedPngCount: 0,
    renderedSlides: new Set<number>(),
    repairCount: 0,
    slideCountRepairCount: 0,
  };
}

export function handlePresentationToolResult(opts: {
  state: PresentationLoopState;
  toolName: string;
  callArgs: Record<string, unknown>;
  callPayload: string;
  res: ComputerToolResult;
  taskId: string;
  canSeeImages: boolean;
  requirements?: PresentationRequirementsContract;
  emitToolStep: (step: ToolStepPayload) => void;
}): {
  allowRepairTurn: boolean;
  stopAfterBatch: boolean;
  failed: boolean;
  failureReason?: string;
} {
  const { state, toolName, callArgs, callPayload, res, taskId, canSeeImages, requirements, emitToolStep } = opts;

  if (toolName === 'presentation_create') {
    const outputPath = typeof callArgs.outputPath === 'string' ? callArgs.outputPath : '';
    const raw = res.raw && typeof res.raw === 'object' ? (res.raw as Record<string, unknown>) : {};
    const proof = raw.execution && typeof raw.execution === 'object' ? (raw.execution as Record<string, unknown>) : {};
    const proofValid =
      res.ok === true &&
      path.resolve(String(raw.outputPath ?? '')) === path.resolve(outputPath) &&
      proof.taskId === taskId &&
      path.resolve(String(proof.outputPath ?? '')) === path.resolve(outputPath) &&
      typeof proof.executionId === 'string' &&
      typeof proof.sha256 === 'string' &&
      (proof.createResult as { ok?: unknown } | undefined)?.ok === true;

    if (res.ok && !proofValid) {
      return {
        allowRepairTurn: false, stopAfterBatch: true, failed: true,
        failureReason: 'presentation_create returned success without a fresh, task-bound artifact proof and exact outputPath.',
      };
    }
    if (!res.ok) {
      state.lastCreateError = res.error ?? 'presentation_create failed.';
      const isSlideCountMismatch = /slide count mismatch/i.test(state.lastCreateError);
      const repairable = /schema validation failed|validation failed|missing required parameter|unknown parameter|invalid type|invalid value|failed content qa:/i.test(state.lastCreateError);
      if (isSlideCountMismatch && state.slideCountRepairCount < 1 && callPayload !== state.failedCreatePayload) {
        state.slideCountRepairCount += 1;
        state.failedCreatePayload = callPayload;
        state.slideCountRepairHint =
          `Poprzednie wywołanie miało niezgodną liczbę slajdów (${state.lastCreateError}). ` +
          `Zachowaj istniejące poprawne treści, uzupełnij brakujące slajdy bez pustych wypełniaczy ani duplikatów i wywołaj \`presentation_create\` z dokładnie ${requirements?.requestedSlideCount ?? ''} slajdami.`;
        return { allowRepairTurn: true, stopAfterBatch: true, failed: false };
      }
      if (repairable && state.repairCount === 0 && callPayload !== state.failedCreatePayload) {
        state.repairCount += 1;
        state.failedCreatePayload = callPayload;
        state.slideCountRepairHint = undefined;
        return { allowRepairTurn: true, stopAfterBatch: true, failed: false };
      }
      return { allowRepairTurn: false, stopAfterBatch: true, failed: true, failureReason: state.lastCreateError };
    }

    const createdSlides = typeof raw.slideCount === 'number'
      ? raw.slideCount
      : typeof (proof.createResult as { slideCount?: unknown } | undefined)?.slideCount === 'number'
        ? (proof.createResult as { slideCount: number }).slideCount
        : Array.isArray((callArgs.spec as { slides?: unknown[] } | undefined)?.slides)
          ? (callArgs.spec as { slides: unknown[] }).slides.length
          : 0;

    state.failedCreatePayload = undefined;
    state.lastCreateError = undefined;
    state.slideCountRepairHint = undefined;
    state.phase = 'inspect';
    state.outputPath = path.resolve(outputPath);
    state.actualSlideCount = createdSlides;
    state.contentQaPassed = true;
    state.ooxmlValid = false;
    state.inspectedValid = false;
    state.visualQaStatus = 'NOT_RUN';
    state.visualReviewImageDelivered = false;
    state.pngCount = 0;
    state.expectedPngCount = createdSlides;
    state.renderedSlides.clear();
    const autoPipeline = raw.autoPipeline && typeof raw.autoPipeline === 'object'
      ? (raw.autoPipeline as { inspectResult?: ComputerToolResult; renderResult?: ComputerToolResult })
      : null;
    if (autoPipeline?.inspectResult) {
      const inspectStep = handlePresentationToolResult({
        ...opts, toolName: 'presentation_inspect', callArgs: { filePath: state.outputPath }, callPayload: '{}', res: autoPipeline.inspectResult,
      });
      if (inspectStep.failed || inspectStep.allowRepairTurn || inspectStep.stopAfterBatch) return inspectStep;
      if (autoPipeline.renderResult) {
        return handlePresentationToolResult({
          ...opts, toolName: 'presentation_render_previews', callArgs: { filePath: state.outputPath }, callPayload: '{}', res: autoPipeline.renderResult,
        });
      }
    }
    return { allowRepairTurn: false, stopAfterBatch: false, failed: false };
  }

  if (toolName === 'presentation_inspect') {
    if (state.inspectedValid) {
      return { allowRepairTurn: false, stopAfterBatch: false, failed: false };
    }
    if (!res.ok) {
      const raw = res.raw && typeof res.raw === 'object' ? (res.raw as Record<string, unknown>) : {};
      const actual = typeof raw.slideCount === 'number' ? raw.slideCount : state.actualSlideCount;
      state.actualSlideCount = actual;
      const isSlideMismatch = /slide count mismatch/i.test(res.error ?? '');
      if (isSlideMismatch && state.slideCountRepairCount < 1) {
        state.slideCountRepairCount += 1;
        state.phase = 'idle';
        state.slideCountRepairHint =
          `Po utworzeniu plik PPTX ma ${actual} slajdów zamiast wymaganych ${requirements?.requestedSlideCount}. ` +
          `Nie oznaczaj zadania jako COMPLETED. Uzupełnij brakujące slajdy bez duplikatów i ponownie wywołaj \`presentation_create\`, a potem \`presentation_inspect\`.`;
        return { allowRepairTurn: true, stopAfterBatch: true, failed: false };
      }
      return { allowRepairTurn: false, stopAfterBatch: true, failed: true, failureReason: res.error ?? 'presentation_inspect failed.' };
    }
    const rawObj = res.raw && typeof res.raw === 'object' ? (res.raw as Record<string, unknown>) : null;
    const hasEvidence = res.text.trim().length > 0 || (rawObj !== null && Object.keys(rawObj).length > 0);
    if (!hasEvidence) {
      return { allowRepairTurn: false, stopAfterBatch: true, failed: true, failureReason: 'NO_RESULT: presentation_inspect returned an empty result without verification evidence.' };
    }
    if (typeof rawObj?.slideCount === 'number') state.actualSlideCount = rawObj.slideCount;
    if (rawObj?.effectsSaved && typeof rawObj.effectsSaved === 'object') {
      state.effectsSaved = rawObj.effectsSaved as { transitionsCount: number; animationsCount: number };
    }
    state.ooxmlValid = rawObj?.ooxmlValid !== false;
    state.inspectedValid = true;
    state.expectedPngCount = state.actualSlideCount;
    state.phase = 'render';
    return { allowRepairTurn: false, stopAfterBatch: false, failed: false };
  }

  if (toolName === 'presentation_render_previews') {
    if (state.visualQaStatus === 'PASSED' && state.phase === 'visual_review') {
      return { allowRepairTurn: false, stopAfterBatch: false, failed: false };
    }
    const raw = res.raw && typeof res.raw === 'object' ? (res.raw as Record<string, unknown>) : {};
    const explicitStatus = raw.visualQaStatus as VisualQaStatus | undefined;
    if (!res.ok) {
      const renderUnavailable =
        explicitStatus === 'SKIPPED' ||
        (state.inspectedValid && /powerpoint|libreoffice|com\b|preview|not found|unavailable/i.test(res.error ?? ''));
      if (renderUnavailable) {
        state.visualQaStatus = 'SKIPPED';
        state.phase = 'visual_review';
        emitToolStep({
          id: `cu-pres-render-skip-${Date.now()}`, kind: 'tool_call',
          title: 'Visual QA: SKIPPED',
          text: `PNG preview rendering skipped (${res.error ?? 'renderer unavailable'}). PPTX passed presentation_inspect, but NO visual preview inspection was performed.`,
          status: 'done', timestamp: Date.now(), verified: false,
        });
        return { allowRepairTurn: false, stopAfterBatch: false, failed: false };
      }
      state.visualQaStatus = 'FAILED';
      return { allowRepairTurn: false, stopAfterBatch: true, failed: true, failureReason: res.error ?? 'presentation_render_previews failed.' };
    }
    const totalSlides = typeof raw.totalSlides === 'number' ? raw.totalSlides : state.actualSlideCount;
    const attached = Array.isArray(raw.attachedSlideIndices) ? raw.attachedSlideIndices : [];
    for (const index of attached) {
      if (typeof index === 'number' && Number.isInteger(index)) state.renderedSlides.add(index);
    }
    const pngCount = typeof raw.pngCount === 'number' ? raw.pngCount : state.renderedSlides.size;
    state.pngCount = pngCount;
    state.expectedPngCount = totalSlides;
    if (!canSeeImages || !res.images?.length) {
      state.visualQaStatus = pngCount > 0 ? 'PARTIALLY_VERIFIED' : 'SKIPPED';
      state.phase = 'visual_review';
      emitToolStep({
        id: `cu-pres-render-novision-${Date.now()}`, kind: 'tool_call',
        title: `Visual QA: ${state.visualQaStatus}`,
        text: 'PPTX passed presentation_inspect; PNG previews could not be reviewed by a vision-capable model.',
        status: 'done', timestamp: Date.now(), verified: false,
      });
      return { allowRepairTurn: false, stopAfterBatch: false, failed: false };
    }
    if (state.renderedSlides.size > 0) state.visualReviewImageDelivered = true;
    // The preview service caps each response to six attached images and labels
    // each batch PARTIALLY_VERIFIED. The loop guard owns cumulative coverage;
    // once all PNGs have been delivered across turns, the per-batch label must
    // not keep the completed review partial. Preserve explicit failure/skip.
    state.visualQaStatus = explicitStatus === 'FAILED' || explicitStatus === 'SKIPPED'
      ? explicitStatus
      : pngCount >= totalSlides && state.renderedSlides.size >= totalSlides && state.visualReviewImageDelivered
        ? 'PASSED'
        : 'PARTIALLY_VERIFIED';
    state.phase = totalSlides > 0 && state.renderedSlides.size < totalSlides ? 'render' : 'visual_review';
  }

  return { allowRepairTurn: false, stopAfterBatch: false, failed: false };
}

export function finalizePresentationReport(
  state: PresentationLoopState,
  requirements: PresentationRequirementsContract | undefined,
  emitToolStep: (step: ToolStepPayload) => void,
): PresentationVerificationReport | null {
  if (!state.outputPath && state.phase === 'idle') return null;
  if (state.phase === 'render' && state.visualQaStatus === 'NOT_RUN' && state.inspectedValid) {
    state.visualQaStatus = 'SKIPPED';
    emitToolStep({
      id: `cu-pres-nopng-${Date.now()}`, kind: 'tool_call',
      title: 'Visual QA: SKIPPED',
      text: formatVisualQaStatusNote({ visualQaStatus: 'SKIPPED', ooxmlValid: state.ooxmlValid }),
      status: 'done', timestamp: Date.now(), verified: false,
    });
  } else if (state.phase === 'visual_review' && state.visualQaStatus === 'NOT_RUN') {
    state.visualQaStatus = state.visualReviewImageDelivered ? 'PARTIALLY_VERIFIED' : 'SKIPPED';
  }
  const fileExists = Boolean(state.outputPath) && existsSync(state.outputPath);
  const expectedCount = state.expectedPngCount || state.actualSlideCount;
  const acceptance = evaluateFinalAcceptance({
    ooxmlValid: state.ooxmlValid,
    contentQaPassed: state.contentQaPassed,
    fileExists,
    requestedSlideCount: requirements?.requestedSlideCount,
    actualSlideCount: state.actualSlideCount,
    requestedEffects: requirements?.requestedEffects,
    effectsSaved: state.effectsSaved,
    requestedVisualQA: requirements?.requestedVisualQA,
    visualQaStatus: state.visualQaStatus,
    renderedSlideIndices: [...state.renderedSlides],
    expectedSlideCount: expectedCount,
    layoutErrors: state.qualityGateErrors,
    repairFailed: state.repairFailed,
    repairRegressed: state.repairRegressed,
  });
  return {
    ooxmlValid: state.ooxmlValid,
    contentQaPassed: state.contentQaPassed,
    fileExists,
    requestedSlideCount: requirements?.requestedSlideCount,
    actualSlideCount: state.actualSlideCount,
    slideCountMatched: acceptance.slideCountMatched,
    requestedEffects: requirements?.requestedEffects,
    effectsSaved: state.effectsSaved,
    requestedVisualQA: requirements?.requestedVisualQA,
    visualQaStatus: state.visualQaStatus,
    pngCount: state.pngCount,
    expectedPngCount: expectedCount,
    overallStatus: acceptance.overallStatus,
    completionLevel: acceptance.completionLevel,
    fullyVerified: acceptance.fullyVerified,
    unmetRequirements: acceptance.unmetRequirements,
  };
}

export function buildPresentationPhaseHint(state: PresentationLoopState): string {
  if (state.phase === 'inspect' && state.outputPath) {
    return `PRESENTATION STATE: "${state.outputPath}" is already created. Call \`presentation_inspect\` next. Do NOT call \`presentation_create\` again.`;
  }
  if (state.phase === 'render' && state.outputPath) {
    return `PRESENTATION STATE: "${state.outputPath}" passed \`presentation_inspect\`. Call \`presentation_render_previews\` next. Do NOT call \`presentation_create\` again.`;
  }
  if (state.phase === 'visual_review' && state.outputPath) {
    return `PRESENTATION STATE: "${state.outputPath}" is already created, inspected, and previews were processed (Visual QA: ${state.visualQaStatus}). Do NOT call \`presentation_create\` again — write the concise final summary now.`;
  }
  return '';
}
