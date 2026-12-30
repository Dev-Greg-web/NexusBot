# Computer Use input and schema hardening report

## 1. Confirmed cause of `INVALID_TOOL_ARGUMENTS`

The exact error is produced by `parseComputerToolCallsDetailed()` in `server/computer-use/computerUseToolCalls.ts`. It is returned when the opening tag is missing the required `name` attribute, contains a duplicate or unsupported attribute, or its attribute syntax cannot be parsed. The accepted tag names are `computer_tool` and `computertool`; accepted attributes are `name` (required) and `args` (optional). With no `args` attribute, the JSON object can be supplied as the paired tag body. The tool name must also resolve to the registered tool set (with only the parser's existing explicit aliases).

The saved execution does not retain the raw model tag. Read-only inspection of `data/nexus.db` found the assistant error at `2026-12-24T13:08:25.114Z`, but no Computer Use tool log for that execution and no raw tag in the saved message. Therefore the exact offending attribute from that past call is **not recoverable** and is not guessed here.

There was a separate, reproducible prompt/parser hazard: the prompt told the model to put JSON in a single-quoted `args` attribute. An apostrophe inside a JSON string can terminate that outer attribute, and the parser's quote-aware tag scanner can then classify the opening tag as incomplete. This does not prove that this exact hazard caused the historical `missing or unsupported attributes` error; it does prove the old instruction could generate invalid tags.

The parser diagnostic is now structured and redacted. It records provider/model, finish reason, task/execution IDs, tag name, attribute names, missing/unsupported names, reason and position. It does not record attribute values or the private prompt. The model prompt now uses a paired tag with a JSON body, avoiding nested quote ambiguity. Invalid completed tags use the existing shared maximum of two repair attempts on the active provider/model; any repaired response is parsed and authorized again before dispatch. Invalid calls are never partially dispatched.

## 2. Desktop Control and human input

The current production tree contains no `GetLastInputInfo` call and no production caller of `readWindowsLastInputAt` or `DesktopControlArbiter.reportActivity()`. A timestamp from Windows therefore does not trigger a takeover in this code. Windows last-input timestamps cannot distinguish physical input from injected AI input.

The supported explicit takeover is the persisted `user_control` mode. It invalidates the GUI lease and blocks subsequent GUI dispatch. Filesystem and Shell operations do not use the GUI arbiter. The focus guard already checks the active window before mutating actions. A flaw remained in the observation path: an AI `computer_active_window` result could overwrite the saved task window after focus had moved to another application. The guard now compares that observation against the saved task window and pauses with `FOCUS_CHANGED` on mismatch, retaining the original window. It does not label a focus change as proof of human input. Validation against the original task window is required to resume.

This check occurs at the next desk-mcp action boundary. It cannot stop an operation that desk-mcp has already accepted unless desk-mcp itself supports cancellation. There is no reliable physical mouse/keyboard activity detector in the present implementation, and this work did not add a keylogger or claim one.

## 3. Web Search HTTP 403

`searchWeb()` uses two distinct request stages:

- Bing search: `https://www.bing.com/search?...`, logged by the HTTP retry layer as module `web-search` / provider `bing`. A failure here aborts search preparation.
- Page retrieval: a plain GET to each of up to five result URLs, logged as module `web-search-page` / provider `http`. No Authorization header or authenticated session is supplied. A page response of 403 is non-retryable and is skipped; search results/snippets remain available with page text absent.

No persisted record of the three reported 403s includes their URL, so the exact historical hosts and paths cannot be established. The code indicates these are page-fetch denials, not an expired NEXUS/Bing token; it does not establish why a publisher denied access (site policy, authentication requirement, or another remote rule). New safe logging records only status, domain, path, and that no Authorization header was sent; query strings and credentials are omitted. A mocked regression test confirms a page-level 403 does not erase the search result or present the snippet as retrieved page text.

## 4. Files changed

- `server/computer-use/computerToolAttributeParser.ts` — parses the allowed tag attributes and produces bounded, redacted diagnostics.
- `server/computer-use/computerToolParseDiagnostics.ts` — logs safe parser diagnostics and builds the bounded repair request.
- `server/computer-use/computerUsePrompt.ts` — gives the model one canonical paired-tag/JSON-body contract.
- `server/computer-use/computerUseToolCalls.ts` — uses the structured attribute parser and exposes diagnostic data while retaining existing accepted tag forms.
- `server/routes/chatRoute.ts` — logs safe diagnostics and applies the shared two-attempt invalid-tag recovery before any tool dispatch.
- `server/computer-use/desktopControlArbiter.ts` — preserves the original task window on mismatch and reports a distinct `FOCUS_CHANGED` pause.
- `server/computer-use/desktopControlArbiterTypes.ts` — keeps shared lease constants and public arbiter types separate from the arbiter implementation.
- `server/computer-use/desktopFocusGuard.ts` — validates active-window observations instead of silently adopting a different foreground app.
- `server/tools/webSearch.ts` — safely records page-level HTTP 403 context.
- `server/__tests__/computerUseToolCalls.test.ts` — schema, instruction, JSON-body and malformed legacy-attribute regression cases.
- `server/__tests__/computerUseInvalidAttributeRecovery.test.ts` — successful bounded repair and exhausted-retry/no-dispatch cases.
- `server/__tests__/desktopFocusGuard.test.ts` — confirms an observation from another app cannot replace the saved task window.
- `server/__tests__/desktopControlArbiter.test.ts` — updates the focus mismatch assertion to the explicit `FOCUS_CHANGED` reason.
- `server/__tests__/webSearch.test.ts` — page-level 403 regression case.
- `ARCHITECTURE.md` — documents the tag format, input-detection limitation, focus behavior and page-level 403 handling.

## 5. Verification results

| Check | Result | Evidence |
|---|---|---|
| Targeted parser, chat recovery, focus/arbiter, and web-search tests | PASS, 41/41 | Vitest run across 7 named test files |
| Full test suite | PASS, 380/380 | Final run: `npm test -- --testTimeout=30000 --maxWorkers=1`; 54 files, 171.68 seconds |
| Server TypeScript check | PASS | `npm run typecheck:server` |
| Production build | PASS | Final `npm run build`; Vite completed. Existing warning: generated JS chunk is 535.25 kB (>500 kB advisory threshold). |
| Historical raw invalid tag | NOT AVAILABLE | Database retained only the final error message; no associated tool log/raw tag |
| Live Computer Use / physical user-input E2E | BLOCKED | Live `GET /api/computer-use/status`: `connected=false`, `running=false`, `deskMcpToolCount=0` |
| Live three-URL 403 replay | NOT RUN | Historical URLs were not retained; no matching request logs exist |

## 6. Remaining limitations

- The exact invalid attribute from the historical incident cannot be named without a raw provider response or retained tag diagnostic.
- No production Windows input watcher can reliably distinguish human input from injected AI input. Explicit User Control and active-window focus validation are the safe mechanisms currently available.
- Focus mismatch prevents subsequent actions at the next safe dispatch boundary; cancellation of an already accepted MCP operation depends on desk-mcp support.
- The 403 instrumentation will identify future denied page paths. It cannot retroactively identify the three old remote URLs or explain a publisher's policy.
- Live Computer Use was not verified because desk-mcp was disconnected. Unit tests are not evidence of live desktop behavior.
