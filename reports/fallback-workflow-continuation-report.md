# Fallback Workflow Continuation — ChatGPT Dots

## Finding

The supplied trace says OpenRouter emitted ordinary assistant text (`Let me start by researching...`) and then stopped. It does not include a `presentation_create` tool tag, `chat-end` log, final SSE event, persisted task/run ID, or database record. Therefore the exact status of that historical run cannot be proven from the evidence supplied. No local artifact containing that run's trace was identified during this analysis.

The code path explains the observed behavior: `chatRoute.ts` calls `runComputerUseLoop` only when `parseComputerToolCallsDetailed(rawAssistantText, ...)` returns at least one valid Computer Use call. A prose-only answer does not start the loop. The loop's continuation is not automatically triggered by a presentation intent, successful `@web_search`, or tool selection in a separate router plan. Thus the model can acknowledge research and end without invoking the selected presentation tool. This is the confirmed implementation-level continuation gap; it does not prove which provider finish reason ended the historical run.

## Questions answered from available evidence

- **Final answer or tool-call turn?** The quoted sentence is plain text, not a tool call. No subsequent call appears in the supplied trace. Whether the provider marked it `stop` is unknown.
- **Model/context after fallback?** `routeChat.ts` passes `accProvider` and `accModelId` to `runComputerUseLoop`; the loop seeds `currentProvider/currentModelId` from those values. This supports model identity propagation when the loop is entered. In this case, prose-only output prevents entry.
- **Was `@computer-use` active?** It may have been requested, but the code only enters the loop after valid parsed tool syntax. The quoted output alone did not activate execution.
- **Orchestrator completion/error?** Not established for the historical run: no event/task record was supplied.
- **Task status / remaining queue / `agent_messages` research result?** Not established; no correlated task ID or database evidence is available.
- **Was `presentation_create` called?** No evidence shows that it was. The provided trace ends before any tool call, and route code requires a parsed call before dispatch.
- **Does `openrouter/free` preserve tool calling?** This implementation uses text-tag Computer Use parsing rather than native provider `tool_calls`. A free model can return prose without tags; no system-level continuation is guaranteed. Provider/model capability was not live-tested here.

## Controlled fallback test

Not run in this pass. The test requested requires a mocked Gemini 503, a configured fallback, mock tool dispatch, orchestrator propagation and workflow continuation. No controlled test result is claimed. Existing unit tests elsewhere do not establish this end-to-end behavior.

## Files changed

Only this report was added. No runtime code was modified.

## Remaining limitations

To prove the historical run status, the correlated server `[chat-end]` / provider event logs and persisted task/run/message records are needed. To verify the proposed fix, add a deterministic route-level regression where a presentation-intent response contains prose but no tool tag, and assert that the run is reported as `NO_RESULT`/failure or enters a bounded continuation turn rather than silently ending. Then test the fallback through the real route with provider and tool boundaries mocked. Do not treat router tool selection alone as execution evidence.

**Status: PARTIALLY DIAGNOSED; no E2E PASS claimed.**
