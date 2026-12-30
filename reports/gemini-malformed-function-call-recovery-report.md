# Gemini MALFORMED_FUNCTION_CALL Recovery Report

## ROOT CAUSE CONFIRMED

The incident log records Gemini `gemini-2.5-flash` finishing with raw `MALFORMED_FUNCTION_CALL` after 8,568 streamed characters. `server/providers/streamers.ts` preserves Gemini's raw finish reason and exposes streamed text; `server/providers/completion.ts` normalizes that provider reason to `error`. The NEXUS Gemini request does not send native `tools`/`functionDeclarations`; Computer Use is represented by NEXUS text tags and validated after streaming. The captured incident did not retain the raw provider payload, so the exact malformed provider-side call/schema cannot be reconstructed. There is no code evidence that a mismatched native tool schema caused this incident.

The application-level cause is confirmed: `classifyStreamOutcome` classified any `MALFORMED_FUNCTION_CALL` with non-empty streamed text as non-retryable, and `routeChatStream` logged/returned `hard_fail_partial`. This protected against replaying partial output but terminated the workflow without a bounded attempt to replace it. Incomplete native calls were not dispatched: tool parsing/dispatch occurs after the route returns, and the native provider call metadata was only diagnostic.

## FIX IMPLEMENTED

- Gemini adapter diagnostics now retain candidate/part counts and bounded function/argument names and value types only; argument values are not logged.
- Cancellation wins over recovery. A simultaneous length/truncation signal is classified as a hard failure, not syntax recovery.
- Partial `MALFORMED_FUNCTION_CALL` gets at most two shared recovery attempts: the active model first, then the configured fallback. The retry receives the same conversation, task/execution IDs, and completed operation IDs. Recovery stops when the operation ledger has an uncertain task operation, on cancellation, or on Emergency Stop.
- Recovery output must be a complete, tag-only, parseable Computer Use response and finish normally. It is emitted as a `replace` delta for parser consumers, not appended to the incomplete JSON/tag. `chatRoute` clears the streaming tag filter and replaces its raw parser input without sending recovered tags to the user as prose. Loop/task consumers use replacement semantics as well.
- The recovered call still passes the existing registered-tool, schema, permission, and execution-ledger checks before dispatch. Failed recovery emits an error and no success event.
- `ARCHITECTURE.md` now documents the recovery and truncation policy.

## REGRESSION TESTS

- `npx vitest run server/__tests__/providerRecoveryAndMalformedCall.test.ts server/__tests__/incompleteTagAndMaxTokens.test.ts --maxWorkers=1` — PASS, 38 tests.
- Coverage includes empty and partial malformed responses, active-model then fallback recovery, replacement event, recovery budget exhaustion, Emergency Stop/cancellation, native-call diagnostics without values, and no recovery on truncation. Existing incomplete-tag recovery remains covered.

## VERIFICATION

- `npm run typecheck:server` — PASS.
- `npm run build` — PASS. Vite reports the existing advisory that the main minified chunk is over 500 kB.
- `npm test -- --testTimeout=30000 --maxWorkers=1` — PASS, 54 files and 381 tests.

## LIVE E2E

- Local `/api/computer-use/status` reported `deskMcpConnected: true`; provider status reported Gemini, OpenRouter, and Antigravity configured/connected. No keys or credentials were read into the report.
- A real `/api/chat` run used the persisted NEXUS Orchestrator primary (`gemini-2.5-flash`) and a unique project test directory: `tmp/gemini-malformed-recovery-e2e-20261224-145724/verified.txt`.
- The normal Gemini + Computer Use workflow executed `fs_write_file` followed by `fs_read_file`; independent filesystem verification confirmed the file exists and exactly matches the generated token. SSE contained both tool steps and completed normally.
- The live run did not reproduce `MALFORMED_FUNCTION_CALL`, so it validates the normal multi-tool path only. The malformed-response recovery itself is deterministically tested with provider-boundary mocks; no claim is made that the rare provider failure was reproduced live. No desktop GUI action was performed.

## REMAINING LIMITATIONS

- The original raw Gemini response body and function-call payload were not retained, so the exact provider-side reason for its malformed call remains unknown.
- Live recovery after an actual Gemini `MALFORMED_FUNCTION_CALL` was not observed; only its router/provider path is covered by deterministic tests.
- The live Computer Use test used local filesystem tools and did not verify GUI/CDP behavior.

## FILES CHANGED FOR THIS FIX

- `server/providers/completion.ts` — bounded native-call diagnostics fields.
- `server/providers/streamers.ts` — safe Gemini function-call metadata collection.
- `server/providers/providerRecovery.ts` — classification, bounded recovery and redacted diagnostic logging.
- `server/computer-use/operationLifecycle.ts` — uncertain-operation ledger check.
- `server/router.ts` — truncation hard-fail, bounded recovery and replacement event.
- `server/routes/chatRoute.ts` — parser replacement handling and shared recovery budget propagation.
- `server/computer-use/computerUseLoop.ts`, `server/computer-use/workflowContinuation.ts`, `server/computer-use/incompleteTagRecovery.ts` — replacement handling across Computer Use recovery/continuation consumers.
- `server/runtime/taskWorkerExecution.ts`, `server/runtime/botDelegation.ts`, `server/skills/upgradeMemory.ts`, `server/skills/summarizeSkill.ts`, `server/skills/reviewSkill.ts` — replacement-aware output accumulation.
- `server/__tests__/providerRecoveryAndMalformedCall.test.ts`, `server/__tests__/incompleteTagAndMaxTokens.test.ts` — deterministic regressions.
- `ARCHITECTURE.md` — documented behavior.

