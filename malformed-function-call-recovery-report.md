# Provider recovery after `MALFORMED_FUNCTION_CALL`

Status: **VERIFIED**

## Confirmed cause

`routeChatStream` keeps a per-request `visitedCandidates` set. When the active Gemini candidate was the last configured candidate after an OpenRouter timeout, the router correctly passed no fallback to `recoverPartialFunctionCall`. The recovery routine nevertheless allowed two calls and had no candidate list to distinguish a useful alternate from the active model. This repeated the same provider/model within one recovery. The visited set itself was correctly scoped to one router request; it did not globally exclude models.

The recovery routine now builds its ordered candidates from the active provider/model and the configured, unvisited fallback passed by the router. It deduplicates exact provider/model pairs for that recovery only and caps calls by the shared limit, candidate count, and remaining budget. Thus no fallback (or an identical fallback) means one call; a distinct fallback means at most two. Separate recovery calls can reuse either pair.

Partial native provider calls remain undispatched. A successful recovery still has to return complete text tags that pass the existing parser, schema and permission checks. No parser or Presentation Engine changes were made.

## Cancellation and timeout

The timeout controller now tags timer aborts with `TimeoutError`, records the first abort cause, and ignores later timer or external-abort events after that cause is latched. Provider stream adapters classify an external abort as non-retryable `cancelled` and an internal timeout as retryable `timeout`. `fetchWithRetry` already blocks retry once its request signal is aborted. Router-level error reporting continues to distinguish TTFT and total stream timeouts and to map Emergency Stop separately.

## Changed files

| File | Lines | Change |
| --- | ---: | --- |
| `server/providers/providerRecovery.ts` | 300 | Recovery candidate deduplication and attempt ceiling |
| `server/providers/timeout.ts` | 75 | Abort reason and first-cause race handling |
| `server/providers/streamers.ts` | 300 | Cancellation versus timeout classification |
| `server/__tests__/providerRecoveryCandidateUniqueness.test.ts` | 81 | Recovery pair uniqueness, ordering, and per-call scope |
| `server/__tests__/openrouterAbortClassification.test.ts` | 86 | Cancellation, timeout, completion, and abort race regressions |
| `ARCHITECTURE.md` | 265 | Recovery and cancellation behavior documented |

## Verification

- New OpenRouter abort classification tests: **PASS, 5/5**.
- Recovery candidate uniqueness tests: **PASS, 4/4**.
- Existing malformed-provider recovery suite: **PASS, 10/10** when run independently.
- `npm test -- --maxWorkers=1`: **PASS, 505/505** across 76 files. Vitest uses an in-memory SQLite DB so Emergency Stop and permission changes do not mutate the running application's persisted database.
- `npm run build`: **PASS**; Vite reported the large JavaScript chunk warning.
- `npm run typecheck:server`: **PASS**.
- `git diff --check`: **PASS** (Git emitted line-ending conversion warnings only).
- Live Gemini/OpenRouter tests: **NOT RUN**, as requested.
- Windows GUI E2E: **NOT RUN**; the existing desktop report records desk-mcp as disconnected, and no desktop action was sent.

## Remaining risks

Provider recovery and the full controlled regression pass. No paid provider request was made. The broader desktop UI handoff remains in progress; the current live test is waiting for explicit UI approval before opening its dedicated Notepad window.
