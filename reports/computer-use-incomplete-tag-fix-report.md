# Computer Use incomplete-tag fix report

## ROOT CAUSE CONFIRMED

`parseComputerToolCallsDetailed` in `server/computer-use/computerUseToolCalls.ts` produces the exact message `A Computer Use tag is incomplete.` when `findTagEnd` cannot find `>` after an opening `<computer_tool`/`<computertool>` token, or when a non-self-closing tag has no matching closing tag. It returns an error and no executable call for that tag.

The execution order is `handleChat` → `prepareChatMessages` → `routeChatStream` → provider stream adapter → `guardedEmit` (raw response accumulated; tag text withheld from client) → after `routeChatStream` resolves, `parseComputerToolCallsDetailed` → bounded existing JSON-argument repair → `runComputerUseLoop`. Thus the parser receives the assembled response after the provider stream has ended; it does not dispatch a partial chunk. Before this change, `chatRoute.ts` only retried parse errors with `errorDetail` (invalid JSON arguments). Incomplete-tag errors have no `errorDetail`, so the route immediately returned `INVALID_TOOL_ARGUMENTS` and skipped tool execution. There was no recovery for a syntactically incomplete tag ending with a normal `stop` finish reason.

The existing router already treats provider `length` / `interrupted` finishes specially: it tries one compact same-candidate recovery and otherwise emits a truncation error. The new route recovery deliberately does not convert those finishes into ordinary syntax repair.

**Historical incident limitation:** the original provider response and finish metadata were not retained in the available logs. Therefore the code-level cause (no completed-tag recovery) is confirmed, but whether that specific response was malformed at model generation or cut by the provider/transport cannot be proven from the historical incident. New bounded diagnostics record provider/model, finish reason, response completeness, structural error, offset, task/execution IDs, and a short redacted excerpt.

## FIX IMPLEMENTED

- Added bounded completed-tag recovery in `server/computer-use/incompleteTagRecovery.ts`. It stays on the active provider/model using `withActiveModel`, preserves the task messages, combines the request signal with Emergency Stop, and makes at most two attempts.
- `chatRoute.ts` invokes recovery only after the response is assembled and only for incomplete-tag parser errors. It executes only a fully parsed registered tool call. Failure, cancellation, Emergency Stop, provider error, or truncation prevents dispatch.
- Existing invalid-JSON recovery remains active. Its remaining retry budget is reduced by any incomplete-tag repair attempts already consumed.
- Added parser error offsets and safe bounded diagnostics. No malformed tag is guessed into a tool call.
- Updated `ARCHITECTURE.md` with the behavior and limits.

## REGRESSION TESTS

`npm test -- --testTimeout=30000 server/__tests__/incompleteTagAndMaxTokens.test.ts` — **PASS, 23/23 tests**.

Coverage includes full tags, tags split across chunks and parsed only after joining, incomplete final tags, malformed JSON separation, prose plus tags, ordinary prose, max-token truncation, repair on the active Gemini model, repair on an active OpenRouter fallback, two-attempt bound, Emergency Stop/cancellation, no dispatch after rejection, and one parsed call for a valid tag. Tests use provider mocks; these are not live-provider E2E evidence.

## LIVE E2E

**BLOCKED / NOT RUN.** The active local server responded on `127.0.0.1:8787`; provider status reported Gemini, OpenRouter, and Antigravity as connected/configured. However `GET /api/computer-use/status` reported `connected: false` for desk-mcp. The requested output already exists at `C:\Users\Asus\Desktop\prezentacja_ChatGPT_dots.pptx`. I did not overwrite it and did not substitute a different output path or claim a successful real workflow. An attempt to start another local server failed with `EADDRINUSE` on port 8787; the already-running process was left untouched. No presentation artifact was created or inspected in this task.

## VERIFICATION

- Targeted regression test: **PASS (23/23)**.
- `npm run typecheck:server`: **PASS** after final code changes.
- `npm run build`: **PASS**. Vite emitted its existing large-chunk advisory (>500 kB); build completed.
- Full `npm test -- --testTimeout=30000`: **PASS on final run, 321/321 tests, 47/47 files** (33.08s). An earlier run under parallel resource contention timed out in four unrelated presentation/HTTP hooks/tests (317/321); the required full command was rerun and passed without code changes to those areas.

## REMAINING LIMITATIONS

- The original raw model output is unavailable, so its exact finish reason cannot be reconstructed retrospectively.
- The real 30-slide `handleChat` → Computer Use → `presentation_create` → `presentation_inspect` → desktop artifact E2E remains unverified because desk-mcp was disconnected and the requested target file already existed.
- The first full-suite run had transient resource-related timeouts, but the final required full-suite run passed.


