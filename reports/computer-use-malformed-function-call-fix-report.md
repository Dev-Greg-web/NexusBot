# MALFORMED_FUNCTION_CALL recovery — verification report

## ROOT CAUSE CONFIRMED

The Gemini SSE adapter reads `candidates[0].finishReason` from the provider response and preserves it as `StreamResult.rawFinishReason`. `normalizeGeminiFinishReason` maps `MALFORMED_FUNCTION_CALL` to normalized `error`. In the same adapter, response parts are inspected separately: text is streamed, and native `functionCall` metadata is recorded by name only. NEXUS does not execute native provider calls or trust their arguments.

Before provider-level classification, an empty result flowed through the router's generic “empty response” retryable error path. That path could move to a configured fallback, but passed the original messages without identifying the malformed function-call outcome or asking the fallback to produce the already-supported Computer Use text-tag format. Thus the fallback was a provider retry, not a controlled repair of this failure type. The parser is downstream and is not the source of `MALFORMED_FUNCTION_CALL`.

No Computer Use operation is executed by a zero-text native call: tool dispatch occurs later, after registered-tag parsing and normal schema/permission checks. Partial output is hard-failed rather than sent to fallback, preventing repeated visible or mutating operations.

## IMPLEMENTATION

- Added provider outcome classification separating empty malformed calls, partial malformed calls, unsupported native calls, cancellation, HTTP errors, timeouts, and transport failures.
- Added safe recovery prompt construction that retains task/execution IDs and completed operation IDs, and forbids repeating successful operations or inventing arguments.
- The router shares a two-attempt recovery budget across candidates, keeps visited-candidate protection, and stops on a second malformed outcome, cancellation, Emergency Stop, or partial output. Fallback uses configured candidates only; existing key rotation, timeout and HTTP fallback classification remain in place.
- Gemini and OpenRouter adapters detect native call metadata without dispatching it. `chatRoute` skips tag parsing and text-tag repair for empty/error responses; `incompleteTagRecovery` rejects empty text and provider-level malformed finishes.
- Computer Use loop passes completed operation IDs into later provider recovery. Recovered text calls still go through existing parsing, schema validation, authorization and duplicate-operation guards.

## FILES

- `server/providers/completion.ts` — normalized provider failure categories and response metadata.
- `server/providers/sse.ts` — typed provider failure kind.
- `server/providers/streamers.ts` — native call detection while preserving raw finish reason.
- `server/providers/providerRecovery.ts` — classifications, bounded recovery prompt and redacted diagnostic log.
- `server/router.ts` — provider-level recovery, shared budget and fallback handling.
- `server/routes/chatRoute.ts` — no empty-response tag parse/recovery; shared chat budget.
- `server/computer-use/incompleteTagRecovery.ts` — explicitly declines empty/provider-level failures and accepts remaining budget.
- `server/computer-use/computerUseLoop.ts` — operation IDs carried forward.
- `server/__tests__/providerRecoveryAndMalformedCall.test.ts` — provider classification, adapter metadata, recovery, cancellation, duplicate-dispatch and tag-recovery regressions.
- `server/__tests__/incompleteTagAndMaxTokens.test.ts` — retained incomplete-tag and token-limit regressions.
- `ARCHITECTURE.md` — current provider/tool-call behavior.

## TEST RESULTS

- Focused: `npm test -- --testTimeout=30000 --maxWorkers=1 server/__tests__/providerRecoveryAndMalformedCall.test.ts server/__tests__/incompleteTagAndMaxTokens.test.ts` — **PASS, 37/37 tests**.
- Full: `npm test -- --testTimeout=30000` — **341 passed / 344; 46 files passed, 3 failed**. Failures were outside provider recovery:
  - `desktopControlArbiter.test.ts`: changed-window snapshot expected `expectedWindow: "PowerPoint"`, received `null`.
  - `integrationsAndFormats.test.ts`: DaVinci capability probe test timed out at 15s.
  - `presentationJsonSerialization.test.ts`: 30-slide presentation test timed out at 30s.
- `npm run typecheck:server` — **PASS**.
- `npm run build` — **PASS**; Vite reported its large-chunk advisory (>500 kB).

## LIVE E2E

**BLOCKED.** The active local NEXUS endpoint reported `desk-mcp connected: false`. The requested Desktop file `C:\Users\Asus\Desktop\prezentacja_ChatGPT_dots.pptx` already exists, so it was not overwritten. No live Computer Use or presentation artifact was run or claimed.

## REMAINING LIMITATIONS

- The historical fallback log proves Gemini reported `MALFORMED_FUNCTION_CALL` with zero characters and that routing moved to OpenRouter. It does not contain the raw provider payload, so no native-call arguments can be reconstructed or independently inspected.
- Tests use deterministic provider and tool mocks; they establish router behavior, not a live Gemini/OpenRouter response.
- Full Vitest remains non-green because of the three unrelated failures above.
