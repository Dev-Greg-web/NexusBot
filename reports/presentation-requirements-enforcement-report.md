# NEXUS — Presentation Engine Hardening Report

## 1. Confirmed Cause of Accepting 12 Slides Instead of 30

- Neither `chatRoutePrompt.ts`, `presentationPlanner.ts`, `presentationService.ts`, nor `computerUseLoop.ts` extracted or enforced a structured requirements contract (`requestedSlideCount`).
- `validatePresentationSpec(...)` only compared `plan.slideOutline.length === slides.length` (when provided) and never checked `slides.length === requestedSlideCount`.
- `presentation_create`, `presentation_inspect`, and `computerUseLoop.ts` accepted any `valid: true` PPTX regardless of actual slide count.
- `createRouteConfig(...)` defaulted `maxTokens` to `8192`, which could truncate large 20–30 slide JSON specs.

## 2. Confirmed Cause of `infographic` Data Loss

- `LAYOUT_ALLOWED_FIELDS.infographic` in `presentationNormalizer.ts` allowed only `['cards', 'centerLabel']`.
- `autoRepairOrDowngradeSlide(...)` in `presentationSlideFallback.ts` only mapped `pillars -> cards` and ignored `insightTitle`, `insightPoints`, and `takeaway`.
- `normalizePresentationSlides(...)` then stripped those unsupported fields, leaving `cards` with `< 2` items and triggering `Slide 8: infographic requires at least 2 cards/pillars.`
- Additionally, `presentation_engine.py` defaulted an empty `infographic.centerLabel` to `"NEXUS"`.

## 3. Confirmed Cause of False Visual QA Reporting

- When `presentation_render_previews` was skipped or unavailable, `computerUseLoop.ts` emitted `PNG Previews Skipped` and still returned `outcome: 'COMPLETED'` without any explicit `VisualQaStatus` (`NOT_RUN | SKIPPED | PASSED | FAILED | PARTIALLY_VERIFIED`) or final-response truthfulness guard.
- There was no check separating OOXML integrity, content QA, exact slide count, effects verification, and PNG Visual QA.

## 4. Modified & Newly Created Files

| File | Lines | Change |
| --- | ---: | --- |
| `server/computer-use/presentation/presentationRequirements.ts` *(new)* | 216 | `PresentationRequirementsContract`, `extractPresentationRequirements`, `mergeSlideBatches`, `VisualQaStatus`, `evaluatePresentationCompletion`, `formatVisualQaStatusNote` |
| `server/computer-use/presentation/presentationGrounding.ts` *(new)* | 133 | `buildGroundingContextBlock`, `extractNumericClaims`, `validateStatisticalGrounding`, `downgradeUngroundedStatSlide` |
| `server/computer-use/presentation/presentationInfographicRepair.ts` *(new)* | 162 | `repairInfographicSlide`, `stripHardcodedAuthorFromSlide`, `isHardcodedAuthorName` |
| `server/computer-use/presentation/presentationDirective.ts` *(new)* | 51 | `isPresentationRequest`, `buildPresentationDirective` with `targetSlideCount`, grounding, and Visual QA rules |
| `server/computer-use/presentation/presentationNormalizer.ts` | 252 | Calls `repairInfographicSlide` and `stripHardcodedAuthorFromSlide` before unknown-field stripping |
| `server/computer-use/presentation/presentationPlanner.ts` | 279 | Enforces `requestedSlideCount`, statistical grounding, and strips hardcoded `"NEXUS Orchestrator"` author |
| `server/computer-use/presentation/presentationEngineRunner.ts` *(new)* | 129 | Extracted artifact proof store, task-keyed requirements registry (no edit to 1323-line `computerUseService.ts`), Python engine runner |
| `server/computer-use/presentation/presentationPreviewService.ts` *(new)* | 183 | Extracted `presentation_render_previews` handler verifying PNG existence/size and honest `VisualQaStatus` |
| `server/computer-use/presentation/presentationService.ts` | 206 | Slimmed from 454 lines; enforces pre/post-build exact slide count and atomic replacement |
| `server/computer-use/presentation/presentationLoopGuard.ts` *(new)* | 247 | Presentation phase machine, bounded slide-count repair turn, honest `Visual QA: SKIPPED` reporting, and completion gate |
| `server/computer-use/computerUseLoop.ts` | 229 | Delegates presentation lifecycle/QA/completion gate to `presentationLoopGuard.ts` |
| `server/routes/chatRoutePrompt.ts` | 142 | Extracts `PresentationRequirementsContract`, injects `GROUNDING CONTEXT`, scales `maxTokens` (`16384`/`32768` for 15–30 slides) |
| `server/routes/chatRouteSkills.ts` *(new)* | 79 | Extracted `/upgrade_memory`, `/summarize`, `/review` slash skills from `chatRoute.ts` |
| `server/routes/chatRoute.ts` | 248 | Passes `presentationRequirements` to `runComputerUseLoop`; appends truthful Visual QA note when status ≠ `PASSED` |
| `server/runtime/taskWorkerContext.ts` | 91 | Extracted task context & presentation prompt builder for leased worker tasks |
| `server/runtime/taskWorkerExecution.ts` | 251 | Scales `maxTokens` for 20+ slides and forwards `presentationRequirements` to `runComputerUseLoop` |
| `server/tools/toolRunner.ts` | 254 | Labels live `@web_search` results explicitly as `GROUNDING CONTEXT` |
| `server/__tests__/presentationRequirementsEnforcement.test.ts` *(new)* | — | Regression tests for scenarios **A–S** |
| `server/__tests__/presentationNormalizationAndLayouts.test.ts` | — | Updated empty `infographic` case (no cards) to match explicit Section 5 downgrade policy for 1-card `infographic` |

Unchanged oversized legacy files (intentionally NOT edited to honor the 300-line cap): `server/computer-use/computerUseService.ts` (1323 lines) and `scripts/presentation_engine.py` (1699 lines).

## 5. New Requirements Flow

`User Prompt` → `extractPresentationRequirements(...)` (`chatRoutePrompt.ts` / `taskWorkerContext.ts`) → `GROUNDING CONTEXT` + `buildPresentationDirective(...)` → `setTaskPresentationRequirements(taskId, req)` (`computerUseLoop.ts`) → `validatePresentationSpec(..., req)` (pre-build) → Python engine build → post-build `qaResult.slideCount === req.requestedSlideCount` → `presentation_inspect` (separate `ooxmlValid`, `slideCountMatched`, `effectsSaved`) → `presentation_render_previews` (explicit `VisualQaStatus`) → `finalizePresentationReport` (`evaluatePresentationCompletion`).

## 6. Exact Slide Count Enforcement

- `extractPresentationRequirements` parses explicit slide count (`1..100`) and leaves `requestedSlideCount` as `undefined` when unspecified (never forces 30 slides on generic requests).
- Pre-build: `validatePresentationSpec` rejects `slides.length !== requestedSlideCount` before running Python.
- Post-build: `presentation_create` checks `qaResult.slideCount === requestedSlideCount`; if mismatched, candidate file is discarded and existing target file is not replaced.
- Post-inspect: `presentation_inspect` fails on `slideCount !== requestedSlideCount`.
- Repair: `presentationLoopGuard.ts` allows at most 1 bounded slide-count repair turn instructing the model to add missing slides without duplicates or empty fillers.
- Batching: `mergeSlideBatches(batches, targetCount)` supports ordered multi-batch merging (e.g., 1–10, 11–20, 21–30) with `(layout, title)` deduplication for idempotency.

## 7. Grounding Context Delivery

- `toolRunner.ts` labels real `@web_search` results as `GROUNDING CONTEXT`.
- `buildGroundingContextBlock(...)` injects search results (URLs, domains, snippets, retrieved text) into planning/generation prompts.
- When no search results exist, it explicitly instructs the model NOT to claim facts are verified and NOT to fabricate statistics.

## 8. Statistical Grounding Validation

- `extractNumericClaims(...)` detects concrete percentages (`65%`, `+45%`, `99.2%`), multipliers (`3.2x`), and latency claims (`< 0.5s`, `250ms`).
- `validateStatisticalGrounding(...)` checks `statistics` and `chart` slides against `groundingContext` + `userPrompt`; ungrounded claims fail validation.
- `downgradeUngroundedStatSlide(...)` converts ungrounded `statistics` slides into qualitative `cards` preserving labels/details without fake numbers.

## 9. Test Results

| Command | Result | Details |
| --- | --- | --- |
| `npm run typecheck:server` | PASS | Exit code `0`, 0 errors |
| `npm run build` | PASS | Exit code `0`, Vite built `dist/` in `2.68s` |
| Targeted presentation suites (first run) | 70/71 | 1 intentional contract update needed in `presentationNormalizationAndLayouts.test.ts` (1-card `infographic` downgrade vs empty `infographic` error) |
| Full `npx vitest run --testTimeout=30000` | PASS | **46/46 files, 302/302 tests passed in `34.15s`** |

All 19 regression scenarios **A–S** in `presentationRequirementsEnforcement.test.ts` passed.

## 10. Real End-to-End 30-Slide Polish `ChatGPT Dots` Test

- **Script**: `C:\Users\Asus\.gemini\antigravity\brain\74d697d1-4fed-4f19-9ef8-9e86d061b2b6\scratch\run_real_30_slide_e2e.ts`
- **Engine**: Real `scripts/presentation_engine.py` + real Windows PowerPoint COM + real live `@web_search` + real `verifyPptxFile`.
- **Output file**: `C:\Users\Asus\Desktop\prezentacja_ChatGPT_dots.pptx`
- **Live `@web_search`**: Returned **8 real results** (`https://chatgpt.com/`, `https://chatgpt.com/pl-PL/`, `https://openai.com/index/chatgpt/`, `https://openai.com/pl-PL/index/chatgpt/`, `https://learn.chatgpt.com/docs/web`, `https://learn.chatgpt.com/docs`).
- **First attempt catch**: The engine's content QA rejected the build because `timeline` slides without explicit `phase` defaulted to `'STEP 1'..'STEP 4'`, and atomic replacement **refused to overwrite** the pre-existing 12-slide file (`77101` bytes).
- **Second attempt (with explicit Polish `phase: 'Etap 1'..'Etap 4'`)**: **PASS**
  - `create`: `ok: true`, `status: 'executed'`
  - `infographic` slides 5 & 18: preserved `insightTitle` → `centerLabel`, 3 `insightPoints` → cards, `takeaway` → card
  - `inspect`: `ok: true`, `status: 'verified'`, `slideCount: 30`, `effectsSaved: { transitionsCount: 30, animationsCount: 30 }`
  - `diskVerify`: `valid: true`, `slideCount: 30`, `248128` bytes, `45106` text chars
  - `render`: `ok: true`, `pngCount: 30`, `expectedPngCount: 30`, `visualQaStatus: 'PARTIALLY_VERIFIED'`
  - `finalReport`: `overallStatus: 'COMPLETED'`, `slideCountMatched: true`, `unmetRequirements: []`
- **Note**: This real E2E invoked the real Presentation Engine, real live `@web_search`, and real Windows PowerPoint COM directly from TypeScript; it did **not** call a live external LLM API (Gemini/OpenRouter) to author the 30 slide JSON objects.

## 11. Actual Slide Count

- **Requested**: `30`
- **Actual in `C:\Users\Asus\Desktop\prezentacja_ChatGPT_dots.pptx`**: `30` (verified by both `presentation_inspect` and `verifyPptxFile`).

## 12. Actual Visual QA Status

- **PNG files exported**: `30 / 30` (non-empty files verified on disk).
- **Reported status**: **`PARTIALLY_VERIFIED`** (honest — `presentation_render_previews` attaches up to 6 PNGs per call for vision review, so it does NOT claim all 30 slides were manually/visually inspected in one pass).

## 13. Known Limitations & Unresolved Issues

- **`scripts/presentation_engine.py` default `timeline` phase label**: When `phase` is omitted on a `timeline` slide, the Python engine inserts `'STEP 1'`, which its own content QA flags as `PLACEHOLDER_TEXT`. Passing explicit localized `phase` values avoids this. Editing `presentation_engine.py` (1699 lines) was intentionally skipped to respect the 300-line rule.
- **Vision attachment cap**: `presentation_render_previews` attaches at most 6 PNG images per call; for a 30-slide deck, full vision review requires 5 batched calls.
- **Live LLM authoring not executed**: The real E2E validated live `@web_search`, real Python engine build, real content/OOXML QA, real transitions/animations, and real PowerPoint COM PNG rendering, but slide JSON authoring was supplied deterministically in the E2E script rather than generated by a live Gemini/OpenRouter API call.
- **Parallel Vitest timeout**: Under full 46-file parallel execution on Windows, `--testTimeout=30000` is required because real PowerShell/COM/Python integration tests exceed the default `5000ms` timeout.

## 14. 300-Line Limit Verification

Automated PowerShell check verified **18/18** modified and newly created production code files have `Lines <= 300` (`Over300 = False`). Maximum line count is `279` (`presentationPlanner.ts`).

## 15. `ARCHITECTURE.md` Update

Updated `ARCHITECTURE.md` with accurate descriptions and exact line counts for all modified and newly created files (`presentationRequirements.ts`, `presentationGrounding.ts`, `presentationInfographicRepair.ts`, `presentationDirective.ts`, `presentationNormalizer.ts`, `presentationPlanner.ts`, `presentationEngineRunner.ts`, `presentationPreviewService.ts`, `presentationService.ts`, `presentationLoopGuard.ts`, `computerUseLoop.ts`, `workflowContinuation.ts`, `chatRoute.ts`, `chatRoutePrompt.ts`, `chatRouteSkills.ts`, `taskWorkerExecution.ts`, `taskWorkerContext.ts`, `toolRunner.ts`).
