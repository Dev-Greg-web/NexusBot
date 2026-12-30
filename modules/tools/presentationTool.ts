/**
 * Standalone Native Presentation Tool facade.
 *
 * Independent of desk-mcp and Computer Use GUI control.
 * Reuses the Python Presentation Design Engine (`scripts/presentation_engine.py`)
 * and validated schemas/planner so presentations can be designed, built, inspected,
 * and visually QA'd directly from the Universal Tool Registry and Orchestrator.
 */
export {
  ALL_SLIDE_LAYOUTS,
  PRESENTATION_THEMES,
  type PresentationCardItem,
  type PresentationChartSeries,
  type PresentationChartSpec,
  type PresentationComparisonColumn,
  type PresentationEffectsSpec,
  type PresentationInspectIssue,
  type PresentationInspectResult,
  type PresentationPalette,
  type PresentationPlan,
  type PresentationSlideSpec,
  type PresentationSpec,
  type PresentationStatItem,
  type PresentationStepItem,
  type PresentationThemeId,
  type PresentationValidationResult,
  type SlideLayoutType,
  type SlideOutlineItem,
} from '../presentations/presentationTypes.ts';
export {
  buildPresentationDirective,
  contrastRatio,
  isPresentationRequest,
  resolvePalette,
  validatePresentationSpec,
} from '../presentations/presentationPlanner.ts';
export { executePresentationTool } from '../presentations/presentationService.ts';
export { PRESENTATION_TOOLS } from '../presentations/presentationTools.ts';
