# NEXUS LIVE — Architecture & Reference (Variant B: FREE-FIRST HYBRID)

NEXUS LIVE adds real-time interactive desktop collaboration alongside autonomous **Normal Computer Use** without duplicating Computer Use, Orchestrator, Task Queue, Shared Agent Memory, Smart Router, or `usage_ledger`.

## 1. Two Distinct Modes (Zero Duplication)

| Aspect | Mode 1: Normal Computer Use | Mode 2: SKYDIVE / NEXUS LIVE |
|---|---|---|
| Purpose | Autonomous multi-step task execution | Interactive real-time collaboration (voice, screen, text, cursor, annotations) |
| Cost policy default | Existing NEXUS router settings (unchanged, G.5) | `FREE_ONLY` (`sessionSpendLimitUsd: 0`, `paidApiEnabled: false`, local STT/TTS) |
| Audio / Video / WS | Never started automatically | Started only on explicit Live session start |
| Desktop exclusion | `taskResourceCoordinator` key `'desktop'` | `taskResourceCoordinator` key `'desktop'` under `live:<sessionId>` |
| Shared infrastructure | `computerUseService`, `desk-mcp`, `DesktopControlArbiter`, `FocusGuard`, `killSwitch`, `SqliteTaskRepository`, `taskWorker`, `Shared Agent Memory`, `eventHub` | Same shared infrastructure |

## 2. Backend Modules (`server/live/*`)

- `liveTypes.ts` — Shared contracts (`LiveSessionConfig`, `DEFAULT_LIVE_CONFIG`, `LiveSessionState`, `LiveAnnotation`, WS message unions, `sanitizeLiveConfigPatch`).
- `liveCostPolicy.ts` — Strict cost gate (`evaluateLiveModelAccess`) enforcing `FREE_ONLY` / `HYBRID` / `PAID_ALLOWED` across every routing path.
- `liveSessionManager.ts` — Single-session state machine (`IDLE | CONNECTING | ACTIVE | PAUSED | ERROR | ENDED`), session-scoped consent, barge-in `AbortController`, `killSwitch` hook.
- `liveWsServer.ts` — Real `ws` WebSocket server (`maxPayload: 2 MiB`) mounted on `/api/live/ws` (`127.0.0.1` only), enforcing loopback `Host`/`Origin`, auth (`x-nexus-token` or `nexus_session` cookie), sliding-window rate limits (120 audio/s, 30 control/s), strict JSON validation.
- `liveWsBridge.ts` — Dispatches validated WS client messages to `liveSessionManager`, `handoffLiveToOrchestrator`, and `computerUseService`.
- `liveRoutes.ts` — Authenticated REST endpoints (`/api/live/status`, `/warning`, `/session/start`, `/session/stop`, `/config`, `/barge-in`, `/consent`, `/handoff`, `/text`, `/annotate`, `/annotations/clear`).
- `liveBrainRouter.ts` — Wraps existing `routeChatStream` with `liveCostGuard` (in `server/routerCandidates.ts`) so `manual`, `auto_fallback`, and `free_pool` (incl. `openrouter/free`) all respect Live cost policy. Zero second router; logs usage in existing `SqliteUsageRepository`.
- `realtimeProviderAdapter.ts` & `geminiLiveAdapter.ts` — Optional Gemini Live (`BidiGenerateContent` WS) strictly using backend-only key (`getSecret('gemini')`), completely blocked in `FREE_ONLY`, opt-in + warning + duration/spend cap required in `HYBRID`.
- `liveOrchestratorHandoff.ts` — Packages Live context into existing `SqliteTaskRepository` and releases `'desktop'` so `taskWorker` can run autonomously while Live stays conversational.
- `liveVisionService.ts` — Session-scoped vision (`off | on_demand | event_driven | continuous` >= 1500 ms), `computeScreenHash` delta-throttling, `visionPrivacyPaused`, `excludedWindowPatterns`.
- `liveToolBridge.ts` — Bridges Live tool requests to `computerUseService.executeTool` with consent gate, `'desktop'` mutex, barge-in abort, `killSwitch`, and target annotation hints.

## 3. Local Voice Pipeline (`server/live/*`, G.3)

- `voiceTypes.ts`, `vadSegmenter.ts` — RMS energy VAD utterance segmentation (`16 kHz` mono PCM16, `650 ms` hangover, `250 ms` min speech, `20 s` max utterance, silence drop counter).
- `localWhisperStt.ts` — Real `whisper.cpp` subprocess adapter (44-byte RIFF WAV temp file, `-l pl -nt --no-prints`, `killProcessTreeSafe`, separated `modelProcessingMs` vs `totalWaitMs`). Returns `MISSING_BINARY` / `MISSING_MODEL` cleanly if not installed.
- `localWindowsTts.ts` — Windows SAPI (`System.Speech`) Polish TTS (`Microsoft Paulina Desktop`, text passed via env/stdin — zero shell interpolation), interruptible barge-in via `killProcessTreeSafe`.
  - Local benchmark measured on this host (`Microsoft Paulina Desktop`, `pl-PL`): `latencyMs: 648`, `durationMs: 3506`.
- `liveVoicePipeline.ts` — Connects PCM -> VAD -> TTS barge-in -> STT -> callback -> TTS.

### Binary Download Approval Table (NOT downloaded yet — G.3)

| Component | Version / File | Size | Official Source | License | RAM / VRAM |
|---|---|---:|---|---|---|
| `whisper.cpp` binary (CUDA / CPU) | `whisper-bin-x64` / `whisper-cublas-bin-x64` | ~5–45 MB (CPU) / ~180–350 MB (CUDA) | `https://github.com/ggml-org/whisper.cpp/releases` | MIT | ~0.5–1 GB RAM |
| Whisper model `small-q5_1` | `ggml-small-q5_1.bin` | ~190 MB | `https://huggingface.co/ggerganov/whisper.cpp` | MIT | ~600–900 MB RAM/VRAM |
| Optional Piper TTS (later) | `pl_PL-gosia-medium.onnx` + `.json` | ~63 MB | `https://huggingface.co/rhasspy/piper-voices` | MIT | ~200 MB RAM |

## 4. Electron Dock, Live Window & Overlay (G.4)

- Left-click on Dock Terminal icon (`#term-toggle` in `companion/dock.js`) opens/restores the single **NEXUS LIVE** window (`companion/liveWindow.cjs`) and starts/restores the single session.
- **Quick Task** remains available via System Tray (`companion/trayMenu.cjs`) AND right-click (`contextmenu`) on `#term-toggle`; `dock:quick-command` and backend terminal tools (`shell_exec`, `computer.terminal`) are untouched.
- `companion/overlayAnnotations.js` renders click-through (`pointer-events: none`) `box`, `arrow`, `label`, and `pulse` annotations with TTL auto-expiry and instant `clearAll()` on Emergency Stop, `USER_CONTROL`, or session end.
- Web UI mode switcher: `src/components/live/NexusLiveModeBar.tsx` mounted in `DesktopControlHandoff.tsx` (`src/App.tsx` untouched).

## 5. Security & Cost Invariants

- **FREE_ONLY (Live default):** Unknown price = BLOCKED. Paid model = BLOCKED. Gemini Live = ALWAYS BLOCKED. No paid fallback on any path (`manual`, `auto_fallback`, `free_pool`).
- **HYBRID:** Zero automatic paid switching; explicit opt-in + warning acceptance + `sessionSpendLimitUsd > 0` + `geminiMaxDurationSec > 0` required.
- **API keys:** Never exposed to Electron renderers (`live-preload.cjs` exposes WS URL & auth state only).
- **WebSocket:** `127.0.0.1` loopback only, `Host`/`Origin` check, companion token or `nexus_session` cookie, `2 MiB` payload limit, per-connection rate limiting.
- **Emergency Stop (`killSwitch`):** Immediately revokes Live desktop consent, aborts active turns, stops vision timers, clears overlay annotations, and releases `'desktop'`.
