# NEXUS — Background Execution and Presentation Reliability

## Status

**PARTIALLY VERIFIED.** The code regression suite, server typecheck, and production build pass. The local browser tool route was exercised. A live provider-backed background task could not complete because the worker had no usable OpenRouter key, so a real 30-slide presentation and close-the-tab completion were not verified.

## Root causes

### Chat lifetime

The legacy chat path was request-owned: `src/hooks/useBotChat.ts` held an `AbortController`, and `server/routes/chatRoute.ts` aborted its provider/task work when the HTTP request closed before the response ended. The frontend unmount cleanup also aborted that stream. Therefore changing or closing the chat could terminate a workflow that was still executing inside `/api/chat`.

Explicit `@computer-use` messages without attachments now take a separate durable path: the UI enqueues `/api/tasks`; SQLite owns the task and run state; `taskWorker.ts` leases and runs it independently; the task banner polls persisted state. The original streaming route remains request-bound. Attachments continue to use that route because the background worker does not reconstruct multimodal payloads.

### `presentation_create` JSON

The observed errors are produced at the tool-argument boundary. `parseComputerToolCallsDetailed` passes the tag's argument string to `safeParseToolArgs`; `presentation_create` now uses strict mode, which finds the end of the outer JSON object and rejects any later non-whitespace character or second top-level value before dispatch. The strict boundary does not trim trailing data, guess a repair, or dispatch partial content.

The original failing provider payloads were not captured, so the exact bytes following positions 8522 and 19588 cannot be attributed conclusively to the model versus an upstream provider adapter. The code path confirms that the parser receives the completed Computer Use tag argument; it does not prove which upstream component authored the trailing content. The new tests reproduce the contract violation deterministically.

### Browser search registry

`browser_web_search` was present in the tool list and had an execution branch, but `computerUseService.executeTool` did not include `BROWSER_TOOLS` in its local-tool resolver. The tool could therefore be advertised to the model and still fail with “Tool is not available.” The resolver now recognizes the browser registry entry before dispatching to the existing browser service.

### Provider TTFT timeout

The 60-second message is a first-token timeout from `createStreamTimeoutController`, not a total stream timeout. The router already bounds candidate attempts, skips visited models, and only falls back when a configured next candidate exists and no token has been emitted. It cannot provide a response when the only eligible model is unavailable or slow. I did not increase the timeout or fabricate another model. The task worker now persists provider wait, timeout, recovery, and fallback phases; retry and replay remain bounded by existing task attempts and the pre-tool-dispatch safety marker.

## Changes

- `server/repositories/taskInterfaces.ts`, `server/repositories/sqliteTaskRepo.ts`: persisted phase and tool-dispatch marker within the existing task payload; expired leases are retried only before a tool might have dispatched.
- `server/runtime/taskWorker.ts`, `server/runtime/taskWorkerExecution.ts`, `server/runtime/taskWorkerContext.ts`: backend-owned task execution, persisted provider/tool phase and output state, linked assistant message updates, and context restoration from SQLite. A task with uncertain tool side effects is not automatically replayed.
- `server/routes/taskRoutes.ts`, `server/runtime/eventHub.ts`: enqueue, inspect, cancel, run history, and durable task phase events; new chat IDs are idempotently linked to task messages.
- `src/utils/tasksApi.ts`, `src/hooks/useBotChat.ts`, `src/App.tsx`, `src/components/TaskContextBanner.tsx`, `src/types/ai.ts`: explicit background enqueue, task deep link, status/run polling, cancellation control, and provider phase typing.
- `server/computer-use/computerUseLoop.ts`: durable marker immediately before tool dispatch.
- `server/computer-use/toolArgsParser.ts`, `server/computer-use/computerUseToolCalls.ts`: strict single-object JSON parsing for `presentation_create`; trailing text and multiple JSON values are rejected before execution.
- `server/computer-use/computerUseService.ts`: browser tools are resolved from the actual local registry.
- `server/router.ts`, `server/providers/timeout.ts`: persisted task phase events around provider wait, timeout, recovery, and fallback; corrected the timeout helper comment to match its 60-second TTFT constant. Timeout durations were not changed.
- `ARCHITECTURE.md`: documents the worker lifecycle, JSON boundary, tool routing, and limitations; corrected affected table entries.

Regression coverage added or extended in `server/__tests__/backgroundExecution.test.ts`, `server/__tests__/phase2RouterAndWorker.test.ts`, `server/__tests__/computerUseToolCalls.test.ts`, `server/__tests__/computerUseBrowserDispatch.test.ts`, `server/__tests__/providerRecoveryAndMalformedCall.test.ts`, and `src/__tests__/tasksApi.test.ts`.

## Tests and verification

### Automated

- Targeted regression run: 7 files, 37 tests passed. Covered strict presentation JSON, browser dispatch, provider recovery phases, worker lease/replay handling, and durable task enqueue/context/idempotency.
- `npm test -- --testTimeout=30000`: **PASS**, 57 files and 387 tests; 28.68 seconds.
- `npm run typecheck:server`: **PASS** (`tsc -p tsconfig.server.json --noEmit`).
- `npm run build`: **PASS**; Vite reported a large-chunk advisory (537.38 kB minified JS, over the 500 kB threshold).
- `git diff --check`: no whitespace errors; Git printed line-ending conversion warnings for existing working files.

These tests establish behavior at the tested code and mock boundaries; they are not proof that every configured provider or desktop runtime is available.

### Local runtime attempts

- **Durable background task:** queued task `task-1798123335646-c1s1n` through the local task API. It was persisted as `QUEUED` and picked up by the backend worker without an active chat SSE stream. The worker entered `RECOVERING`; the API then showed `retry_wait` with `Free Pool requires a connected OpenRouter API key.` The provider status surface reported OpenRouter as connected, while the worker could not obtain a usable secret. The task was explicitly cancelled. No provider response or artifact was produced. The unique test directory `D:\FullStackRoad\NexusBot\tmp\acceptance-bg-b8c47cbf634c4bd3a6293800de1a4948` remained empty; no user file was overwritten.
- **Browser tool:** local `/api/computer-use/execute` invoked `browser_web_search` and returned `ok=true`, `status=verified`, `source=local_fs`. It returned `https://chatgpt.com/` and `https://chatgpt.com/pl-PL/` for the query “ChatGPT Dots”; dispatch worked, but the result relevance was poor and does not verify successful research about Dots.
- **Provider fallback and presentation:** no live model call or PPTX generation was performed. The worker’s missing usable OpenRouter key blocked that test; paid provider calls were not attempted. The deterministic parser test verifies preservation of all 30 slides in a valid payload and rejection of trailing content, but no real 30-slide artifact was created or inspected.
- **Close/minimize/reopen UI:** not run as a live GUI scenario. The worker/API separation and route tests support client-independent execution, but the attempted task did not reach provider generation, so successful completion after closing a tab remains unverified.

## Reliability and limitations

- A browser tab closing no longer owns or cancels an explicitly enqueued background task; explicit task cancellation remains available. The legacy foreground chat stream still aborts with its request.
- Tasks with attachments remain foreground-only.
- After a tool dispatch may have begun, worker recovery deliberately fails the task rather than risking duplicate side effects. This can leave an uncertain operation for the user to inspect.
- Provider fallback is only to models configured and eligible for the agent/router. A TTFT timeout with no remaining candidate becomes a bounded failure; this change does not guarantee provider availability.
- The status/key discrepancy for OpenRouter needs separate credential-state investigation; it prevented live fallback validation.
- `presentation_create` rejects malformed payloads safely but does not split a large payload into multiple tool calls. The actual extra trailing bytes from the reported live errors remain unavailable for attribution.
- Browser tool availability is fixed, but search quality for the tested query was inadequate.
- No real desktop GUI, Emergency Stop interaction, or Visual QA of a generated presentation was performed in this run.
