# NEXUS — Workflow Continuation Fix Report

## 1. Confirmed Root Cause

1. **In `server/routes/chatRoute.ts`:**
   - `prepareChatMessages(...)` computed `planToolRouting(...)` (`server/routes/chatRoutePrompt.ts`), but discarded the routing plan and returned only `{ messages, systemMessages }`.
   - After `routeChatStream(...)`, `runComputerUseLoop(...)` ran **only** when `computerCalls.calls.length > 0 && computerCalls.errors.length === 0`.
   - A prose-only response (e.g., `"Let me start by researching \"ChatGPT Dots\"..."`) fell straight through to `finally` and logged `[chat-end]` with `status: 'completed'`, `finishReason: 'stop'`, without executing any tool.
2. **In `server/runtime/taskWorkerExecution.ts`:**
   - The exact same gap existed for queued background tasks: `routingPlan` was computed for the prompt, but prose-only responses skipped `runComputerUseLoop(...)` and completed without calling the required tool.
3. **Fallback Provider/Model Promotion:**
   - Subsequent calls (`INVALID_TOOL_ARGUMENTS` repair, continuation turns, and turns inside `runComputerUseLoop`) previously reused the original `routeConfig`, risking re-attempting the failed primary provider (e.g., Gemini after HTTP 503) instead of keeping the active fallback provider/model (`openrouter`).
4. **Empty `presentation_inspect` Guard:**
   - `computerUseLoop.ts` previously set `inspectedValid = true` on `res.ok === true` without verifying that `presentation_inspect` returned non-empty text or structured `raw` evidence.

---

## 2. Modified & Added Files

| File | Change |
| --- | --- |
| `server/computer-use/workflowContinuation.ts` *(new)* | Shared helper: `MAX_PROSE_CONTINUATIONS = 2`, `taskRequiresToolExecution`, `withActiveModel`, `buildContinuationPrompt`, `continueProseOnlyWorkflow` |
| `server/routes/chatRoutePrompt.ts` | Returns `routingPlan` and `explicitComputerUse` alongside `messages` and `systemMessages` |
| `server/routes/chatRoute.ts` | Invokes `continueProseOnlyWorkflow` for prose-only responses on executable tool tasks; emits `Workflow Continuation (attempt/max)` `tool_step`; uses `withActiveModel` for `INVALID_TOOL_ARGUMENTS` retries and `runComputerUseLoop` |
| `server/runtime/taskWorkerExecution.ts` | Same continuation hook for queued background tasks; passes `withActiveModel` to `runComputerUseLoop`; prefixes parse errors with `INVALID_TOOL_ARGUMENTS:` |
| `server/computer-use/computerUseLoop.ts` | Uses `withActiveModel` on subsequent loop turns; rejects empty `presentation_inspect` responses (`NO_RESULT`) instead of setting `inspectedValid = true` |
| `server/__tests__/workflowContinuation.test.ts` *(new)* | Regression tests A–J covering conversational pass-through, continuation, loop bounds, fallback pinning, empty inspect guard, `INVALID_TOOL_ARGUMENTS`, Emergency Stop, idempotency, and `agent_messages` research propagation |
| `server/__tests__/workflowPresentationFallbackE2E.test.ts` *(new)* | Deterministic mock E2E: Gemini 503 → OpenRouter fallback → prose-only response → continuation → 30-slide Polish `ChatGPT Dots` `presentation_create` + `presentation_inspect` + disk check |

No new orchestrator, router, queue, or second Computer Use system was created.

---

## 3. Continuation Mechanism & Safeguards

- **Tool Requirement Detection (`taskRequiresToolExecution`)**:
  - Returns `required: false` when the agent lacks Computer Use permissions or when no executable tool step is both `available` and `permitted` (conversational questions finish normally in 1 call).
  - Returns `required: true` for explicit `@computer-use` invocations or routing plans containing ready executable tools (`presentation`, `computer_use`, `terminal`, `code_runner`, `notebooklm`, `gemini`, `video_editing`, `davinci_resolve`, `document`, `filesystem`).
  - Pre-executed read-only context steps (`research`, `files`, `system_info`) do not force `<computer_tool>` tags.
- **Loop Cap**:
  - Bounded to `MAX_PROSE_CONTINUATIONS = 2` attempts.
  - If prose-only persists after the cap, returns `NO_RESULT` (never silent `COMPLETED`).
- **Active Fallback Provider/Model Preservation (`withActiveModel`)**:
  - Promotes the active `provider`/`modelId` from `meta` events to `primary` on subsequent turns while retaining the remaining fallback chain.
- **Safety Preserved**:
  - `killSwitch.isStopped()` and `AbortSignal` are checked before and after every continuation call.
  - `INVALID_TOOL_ARGUMENTS` parsing, schema validation, JSON repair, and `Emergency Stop` remain enforced.
  - Note: in tests, after `killSwitch.activate()` + `killSwitch.release()`, `computerUseService.resume()` must also be called because the kill hook intentionally pauses the service until explicit resume.
  - When `hasPriorToolResults` is true, the continuation prompt instructs the model not to repeat already completed tools.

---

## 4. Verification Results

### Commands Run

| Command | Result | Details |
| --- | --- | --- |
| `npm run typecheck:server` | PASS | Exit code `0`, 0 TypeScript errors |
| `npm run build` | PASS | Exit code `0`, Vite built `dist/` in `2.77s` |
| Targeted suite (`workflowContinuation`, `workflowPresentationFallbackE2E`, `chatRouteToolLeak`, `computerUseToolCalls`, `orchestratorAutonomousRecovery`, `orchestratorRecoveryAndMultiAgent`, `computerUseSchemaValidation`) | PASS | `7/7` files, `44/44` tests passed in `11.08s` |
| `npm test` (default 5s timeout) | PARTIAL (timeout only) | `40/45` files passed (`279/286` tests); `7` tests hit Vitest's `5000ms` default timeout under heavy parallel load (`0` assertion failures) |
| `npx vitest run --testTimeout=15000` | PASS | `45/45` files, `286/286` tests passed in `31.17s` |

### Regression Tests A–J (`server/__tests__/workflowContinuation.test.ts`)

- **A** (conversational prose-only, no tool required): PASS — 1 model call, normal completion, no continuation.
- **B & D** (prose-only on tool task → continuation → mocked tool call): PASS — `Workflow Continuation (1/2)` emitted, `presentation_create` and `presentation_inspect` executed.
- **C** (consecutive prose-only responses): PASS — stopped at `MAX_PROSE_CONTINUATIONS = 2` with `NO_RESULT`.
- **E** (Gemini 503 → OpenRouter fallback): PASS — active provider/model preserved via `withActiveModel`.
- **F** (empty `presentation_inspect` result): PASS — `outcome === 'FAILED'`, reason contains `NO_RESULT`.
- **G** (invalid tool call after continuation): PASS — returned `invalid_tool_args` with `hasToolSyntax: true`.
- **H** (Emergency Stop during continuation): PASS — `status === 'stopped'`, `attempts === 0`, 0 model calls.
- **I** (idempotency): PASS — continuation prompt explicitly instructs not to repeat completed tools when prior results exist.
- **J** (research result in `agent_messages`): PASS — `VERIFIED_RESEARCH_MARKER` injected into initial call and preserved in continuation call.

### Controlled Fallback E2E (`server/__tests__/workflowPresentationFallbackE2E.test.ts`)

- **Type**: **Deterministic mock E2E** (NOT a live provider API call).
- **Scenario**: 30 slides, Polish language, topic `ChatGPT Dots`, mocked Gemini HTTP 503 → OpenRouter (`openai/gpt-4o-mini`) fallback → prose-only first OpenRouter response → `Workflow Continuation (1/2)` → `presentation_create` → `presentation_inspect` → disk artifact check.
- **Result**: PASS
  - Fallback SSE event emitted (`gemini / gemini-2.5-flash` → `openrouter / openai/gpt-4o-mini`).
  - Continuation turn and subsequent loop turn pinned to `openrouter / openai/gpt-4o-mini`.
  - Executed tools: `['presentation_create', 'presentation_inspect']`.
  - Real file written to temporary directory and verified present.
  - Note: because the E2E mock writes a placeholder payload rather than a binary PPTX ZIP archive, `verifyPptxFile(...)` correctly rejected it as missing `PK\x03\x04` (confirming real OOXML validation cannot be fooled by mock bytes).

---

## 5. Known Limitations

- **Live Provider Verification**: A live Gemini 503 → OpenRouter call against external APIs was not run here; fallback E2E was verified deterministically with mocks.
- **OpenRouter Model Tool-Tag Reliability**: Not all OpenRouter models reliably follow `<computer_tool ... />` XML/JSON formatting. This fix detects prose-only responses and retries up to 2 times, but cannot guarantee a non-capable model will emit valid tool syntax.
- **Default 5s Vitest Timeout**: Under full parallel execution (`45` files), several real-disk/PowerShell/SQLite integration tests exceed `5000ms` unless run with `--testTimeout=15000`.
