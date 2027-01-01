# NEXUS — Architecture

> **Cel dokumentu:** szybka orientacja w strukturze systemu, granicach modułów, przepływach danych i kontraktach.  
> Szczegółowy spis plików znajduje się na końcu; opis funkcji nie zastępuje kodu ani testów.

## 1. System w skrócie

NEXUS to lokalny system AI z interfejsem React, backendem Node.js/TypeScript i Windows Companion opartym na Electronie.

| Warstwa | Technologia / odpowiedzialność |
|---|---|
| Frontend | React + Vite; workspace botów, czaty, ustawienia, obserwowalność zadań |
| Backend | Node.js + TypeScript; API na `127.0.0.1:8787`, routing modeli, agenci, zadania i narzędzia |
| Dane | SQLite (`node:sqlite`, WAL), repozytoria i migracje |
| Dostawcy AI | Google Gemini, OpenRouter, oficjalny Google Antigravity CLI (`agy`) |
| Desktop | Electron Companion, Dock, kontrola pulpitu i okna NEXUS LIVE |
| Automatyzacja | Computer Use (`desk-mcp`), Browser, narzędzia lokalne i silniki dokumentów/mediów |

### Główne zasady architektury

1. **Jeden właściciel każdej funkcji.** Moduły korzystają ze wspólnych usług przez istniejące kontrakty; nie tworzą równoległych routerów, kolejek, orchestratorów ani mechanizmów kontroli pulpitu.
2. **Orchestrator jest jeden.** Chroniony `nexus-orchestrator` planuje, deleguje, koordynuje i ocenia wykonanie.
3. **Computer Use i NEXUS LIVE to dwa tryby.** Zwykły Computer Use wykonuje zadania autonomicznie; LIVE zapewnia ciągłą, interaktywną sesję.
4. **Operacje na pulpicie są serializowane.** `DesktopControlArbiter`, Focus Guard, zgody użytkownika i Emergency Stop pozostają wspólnym mechanizmem bezpieczeństwa.
5. **Sukces wymaga dowodu.** Wynik narzędzia, istnienie pliku, poprawność struktury i wizualna kontrola artefaktu to odrębne poziomy weryfikacji.
6. **Koszty są kontrolowane.** Free Pool dopuszcza wyłącznie modele z ceną wejścia i wyjścia równą zero.

## 2. Mapa repozytorium

Poniższy układ opisuje docelowe granice odpowiedzialności. Faktyczne ścieżki implementacji należy potwierdzać w repozytorium; nie przenosić plików wyłącznie na podstawie tej mapy.

```text
NexusBot/
├── apps/
│   ├── frontend/
│   │   └── src/
│   │       ├── App.tsx
│   │       ├── main.tsx
│   │       ├── index.css
│   │       ├── components/
│   │       │   ├── ai/ (BotAiConfigSection.tsx, ModelCatalog.tsx)
│   │       │   ├── canvas/ (CanvasPanel.tsx)
│   │       │   ├── chat/ (BotDelegationCard.tsx, ChatHistoryDrawer.tsx, ChatMessageItem.tsx, CodeBlock.tsx, MarkdownRenderer.tsx, MessageEditor.tsx)
│   │       │   ├── composer/ (AttachmentStrip.tsx, ChatComposer.tsx, CommandAutocomplete.tsx, PlusMenu.tsx)
│   │       │   ├── computer-use/ (ComputerUseBanner.tsx, ComputerUsePanel.tsx, DesktopControlHandoff.tsx, SpecializationsTab.tsx)
│   │       │   ├── live/ (NexusLiveModeBar.tsx)
│   │       │   ├── mascots/ (ClayMascotSvg.tsx, clayShapes.ts, FuzzyMascotSvg.tsx, fuzzyShapes.ts, MascotPicker.tsx)
│   │       │   ├── orchestrator/ (OrchestrationPanel.tsx)
│   │       │   ├── settings/ (AgentMemoryTab.tsx, DockProfileEditor.tsx, DockSettingsTab.tsx, ProviderCard.tsx, ProviderKeyList.tsx, SettingsModal.tsx, SmartRouterTab.tsx)
│   │       │   ├── tasks/ (TaskObservabilityCenter.tsx, TaskObservabilityDetail.tsx, TaskObservabilityPanelsA.tsx, TaskObservabilityPanelsB.tsx, TaskObservabilityPanelsC.tsx)
│   │       │   ├── BotAvatar.tsx / BotDetailsPanel.tsx / BotLivePreview.tsx / BotModal.tsx / BotWorkspace.tsx
│   │       │   ├── ContextMenu.tsx / DeleteConfirmModal.tsx / EffortSelector.tsx / ErrorBoundary.tsx
│   │       │   ├── ModelFilterBar.tsx / ModelSelector.tsx / ModelSelectorRow.tsx / ModelSelectorTrigger.tsx
│   │       │   ├── NexusLogo.tsx / NotificationCenter.tsx / Sidebar.tsx / SidebarBotRow.tsx
│   │       │   └── TaskContextBanner.tsx / ThinkingTimeline.tsx
│   │       ├── constants/ (bots.ts, skills.ts, tools.ts)
│   │       ├── hooks/ (useActivitySync.ts, useAgentsBootstrap.ts, useBackgroundChatSync.ts, useBotChat.ts, useModelCatalog.ts)
│   │       ├── services/ (models.ts)
│   │       ├── types/ (ai.ts, bot.ts, taskObservability.ts, thinking.ts)
│   │       ├── utils/ (agentsApi.ts, api.ts, apiClient.ts, attachments.ts, botMigration.ts, ...)
│   │       └── __tests__/
│   │           ├── botMigration.test.ts / chatStreamHelpers.test.ts / desktopControlHandoff.test.ts
│   │           ├── dockSettingsHelpers.test.ts / markdownRenderer.test.ts / modelFiltersAndEffort.test.ts
│   │           └── sseClient.test.ts / taskObservabilityApi.test.ts / tasksApi.test.ts
│   ├── desktop/
│   │   ├── anim-clay.css / anim-fuzzy.css / anim-ghost.css / anim-heart.css / anim-orb.css
│   │   ├── assets/skydive/README.md
│   │   ├── backendClient.cjs / desktopControlUi.js / dock.css / dock.html / dock.js / dock-animations.css
│   │   ├── dockDiagnostics.cjs / dockIpc.cjs / dockQuickBar.js
│   │   ├── ghost-mascot.js / heart-mascot.js / mascots.js / orb-mascot.js
│   │   ├── humanActivityMonitor.cjs / live.css / live.html / live.js / live-preload.cjs / liveWindow.cjs
│   │   ├── main.cjs / overlay.css / overlay.html / overlay.js / overlayAnnotations.js / overlayController.cjs
│   │   ├── overlay-frame.css / overlay-frame.html / overlay-frame.js / overlay-frame-preload.cjs
│   │   ├── overlay-preload.cjs / overlayWindows.cjs / positionStore.cjs / preload.cjs / quickChatClient.cjs
│   │   └── skydive.css / skydiveMascot.js / skydiveState.js / skydiveWsClient.js / sound.js / trayMenu.cjs
│   └── backend/
│       ├── index.ts
│       └── routes/
│           ├── chatRoute.ts / chatRouteContext.ts / chatRouteDelegation.ts / chatRouteHelpers.ts
│           ├── chatRoutePrompt.ts / chatRouteSkills.ts / companionRoutes.ts
│           ├── computerUseBrowserRoutes.ts / computerUseRoutes.ts / durableRoutes.ts
│           └── keyRoutes.ts / memoryRoutes.ts / orchestrationRoutes.ts / proactiveRoutes.ts / taskRoutes.ts
│
├── modules/
│   ├── agents/         (agentRegistry.ts, botDelegation.ts, delegationDispatcher.ts, delegationParser.ts)
│   ├── browser/        (browserRelevance.ts, browserService.ts, browserTools.ts, chromeAuthBarrier.ts, chromeCdpClient.ts, chromeSessionManager.ts, chromeSessionTools.ts, chromeTabRegistry.ts, ssrfGuard.ts)
│   ├── computer-use/   (appLifecycleManager.ts, chromeSession.ts, computerKeyboardContract.ts, computerToolAttributeParser.ts, computerToolParseDiagnostics.ts, computerUseApprovalFlow.ts, computerUseCapture.ts, computerUseCommand.ts, computerUseDeskDispatch.ts, computerUseLocalDispatch.ts, computerUseLoop.ts, computerUseLoopFeedback.ts, computerUseOverlayMapper.ts, computerUsePermissions.ts, computerUsePrompt.ts, computerUseRedaction.ts, computerUseRepo.ts, computerUseService.ts, computerUseStatusBuilder.ts, computerUseTagRepair.ts, computerUseToolCalls.ts, computerUseToolClassification.ts, computerUseToolDiscovery.ts, computerVerificationGuard.ts, deskMcpClient.ts, deskMcpLifecycle.ts, deskMcpManager.ts, desktopFocusGuard.ts, dsmlDetection.ts, gitSafeService.ts, humanActivityDetector.ts, incompleteTagRecovery.ts, legacyTagRepair.ts, liveDesktopObserver.ts, localFileService.ts, localShellService.ts, loopRepeatGuard.ts, operationLifecycle.ts, postActionExecution.ts, postActionVerifier.ts, processSpawn.ts, screenContentGuard.ts, screenshotFreshness.ts, specializationsSnapshot.ts, toolArgsParser.ts, toolSchemaValidator.ts, workflowContinuation.ts, workflowOutcomeAggregation.ts)
│   ├── documents/      (documentService.ts, documentTools.ts)
│   ├── integrations/
│   │   ├── gemini/     (geminiService.ts, geminiTools.ts)
│   │   └── notebooklm/ (notebooklmService.ts, notebooklmTools.ts)
│   ├── media/
│   │   ├── audio/      (audioService.ts, audioTools.ts)
│   │   └── video/      (mediaProbe.ts, resolveBridge.ts, resolveDiscovery.ts, videoEditingService.ts, videoEditingTools.ts)
│   ├── memory/         (sqliteAgentMemoryRepo.ts, sqliteMemoryRepo.ts)
│   ├── nexus-live/     (cdpBrowserActions.ts, edgeNeuralTts.ts, freeVisionTool.ts, geminiLiveAdapter.ts, groqLiveBrain.ts, liveBrainRouter.ts, liveCostPolicy.ts, liveInstantActions.ts, liveOrchestratorHandoff.ts, liveRoutes.ts, liveSessionManager.ts, liveToolBridge.ts, liveTypes.ts, liveVisionService.ts, liveVoicePipeline.ts, liveWsBridge.ts, liveWsServer.ts, localPiperTts.ts, localWhisperStt.ts, localWindowsTts.ts, realtimeProviderAdapter.ts, reelsEditorService.ts, vadSegmenter.ts, voiceLockService.ts, voiceTypes.ts)
│   ├── orchestrator/   (orchestrationEngine.ts, orchestrationRecovery.ts, systemOrchestrator.ts, workflowOrchestrator.ts)
│   ├── presentations/  (legacyGrounding.ts, legacyPlanner.ts, presentationDirective.ts, presentationEngineRunner.ts, presentationGrounding.ts, presentationIconNormalizer.ts, presentationInfographicRepair.ts, presentationLoopGuard.ts, presentationNormalizer.ts, presentationOutlineMapper.ts, presentationPlanner.ts, presentationPreviewService.ts, presentationQaRepair.ts, presentationQualityGate.ts, presentationRequirements.ts, presentationService.ts, presentationSlideFallback.ts, presentationSources.ts, presentationTools.ts, presentationTypes.ts)
│   ├── proactive/      (goalEngine.ts, proactiveCoordinator.ts, proactiveEngine.ts)
│   ├── router/         (modelSuitability.ts, router.ts, routerCandidates.ts, routerState.ts, toolContinuation.ts)
│   ├── scheduler/      (cron.ts, scheduler.ts)
│   ├── skills/         (codeRunner.ts, codeRunnerSecurity.ts, reviewChecks.ts, reviewSkill.ts, summarizeSkill.ts, upgradeMemory.ts)
│   ├── tasks/          (executionTimeline.ts, modelCapabilities.ts, providerAttemptObserver.ts, selfHealingGuard.ts, sqliteTaskRepo.ts, taskDesktopGate.ts, taskInterfaces.ts, taskObservability.ts, taskResourceCoordinator.ts, taskRowMappers.ts, taskToolRepair.ts, taskVerifier.ts, taskVerifierExtras.ts, taskWorker.ts, taskWorkerContext.ts, taskWorkerDelegation.ts, taskWorkerExecution.ts, taskWorkerMessages.ts, taskWorkerOutcome.ts, taskWorkflowCheckpoints.ts)
│   └── tools/          (computeriusRoutingRules.ts, computeriusSpecializations.ts, presentationTool.ts, toolRegistry.ts, toolRegistryBuiltins.ts, toolRunner.ts, universalToolRouter.ts, webSearch.ts)
│
├── shared/
│   ├── contracts/       (computerUseTypes.ts, types.ts)
│   ├── database/
│   │   ├── db/          (connection.ts, migrations.ts, migrationSql.ts, migrationSqlV2.ts)
│   │   └── repositories/ (activityRepo.ts, agentMappers.ts, companionSettingsRepo.ts, interfaces.ts, proactiveInterfaces.ts, sqliteAgentMessageRepo.ts, sqliteAgentRepo.ts, sqliteMessageRepo.ts, sqliteProactiveRepo.ts, sqliteRouterStateRepo.ts, sqliteTaskArtifactRepo.ts, sqliteUsageRepo.ts)
│   ├── desktop-control/ (desktopControlArbiter.ts, desktopControlArbiterTypes.ts, desktopControlAuth.ts, desktopControlPreflight.ts, desktopControlState.ts)
│   ├── event-hub/       (activityWatchdog.ts, eventHub.ts, eventHubOverlayTypes.ts)
│   ├── providers/       (antigravity.ts, apiRetry.ts, completion.ts, effortMapping.ts, gemini.ts, openrouter.ts, providerRecovery.ts, repetitionGuard.ts, sse.ts, streamers.ts, timeout.ts)
│   └── security/        (companionAuth.ts, keyRotation.ts, killSwitch.ts, memoryPermissions.ts, secrets.ts, sessionAuth.ts)
│
├── reels-templates/
│   ├── package.json / package-lock.json / tsconfig.json
│   ├── public/fonts/    (SFPRODISPLAY*.OTF)
│   └── src/             (DynamicReel.tsx, Root.tsx, index.ts)
│
├── scripts/             (dev-all.mjs, document_engine.py, docx_xml_edit.py, ppt_com_helper.py, presentation_engine.py, verify-*.mjs)
├── tools/
│   ├── piper/           (piper.exe, onnxruntime*.dll, piper_phonemize.dll, espeak-ng-data/)
│   └── whisper/         (whisper-server.exe, whisper-cli.exe, whisper.dll, ggml*.dll, cublas*.dll, cudart*.dll)
├── docs/
│   ├── architecture/    (NEXUS_ARCHITECTURE_1.0.md, NEXUS_TARGET_ARCHITECTURE.md, PHASE_1_DURABLE_CORE.md)
│   ├── audit/           (NEXUS_ARCHITECTURE_MAP.md, NEXUS_COMPLETE_AUDIT.md, NEXUS_TEST_REPORT.md)
│   ├── computer-use/    (COMPUTER_USE_COMMAND.md)
│   └── roadmap/         (NEXUS_DEVELOPMENT_ROADMAP.md, NEXUS_TECHNICAL_DEBT.md)
├── tests/server/        (80+ testów jednostkowych, integracyjnych i E2E)
├── package.json
├── tsconfig.json / tsconfig.app.json / tsconfig.node.json / tsconfig.server.json
└── vite.config.ts / vitest.config.ts / vitest.setup.ts
```

### Granice warstw

- `apps/*` uruchamia i składa system; nie powinno przejmować logiki domenowej modułów.
- `modules/*` posiada logikę konkretnej funkcji, jej typy, narzędzia, testy i UI należące wyłącznie do tej funkcji.
- `shared/*` zawiera wyłącznie mechanizmy używane przez więcej niż jeden moduł, np. kontrakty, Event Hub, bezpieczeństwo i kontrolę pulpitu.
- `tests/*` przechowuje testy przekrojowe i E2E; testy jednostkowe mogą pozostać przy module, jeśli tak działa istniejący runner.
- `data/*`, sekrety i profile przeglądarki nie są kodem źródłowym i nie mogą trafiać do paczek kontekstowych.

## 3. Moduły i odpowiedzialności

| Moduł | Właściciel odpowiedzialności | Korzysta z |
|---|---|---|
| `computer-use` | Wykonanie zadania przez narzędzia lokalne/GUI, Focus Guard, lifecycle operacji i weryfikacja akcji | `desk-mcp`, Arbiter, Tasks, Browser, Tools |
| `nexus-live` | Jedna aktywna sesja LIVE, audio, wizja, interakcja na żywo i przekazanie zadania | Computer Use, Browser, Orchestrator, Event Hub |
| `orchestrator` | Plan, delegowanie, DAG, status, odzyskiwanie i raport końcowy | Agents, Tasks, Memory, Tools |
| `agents` | Rejestr agentów, możliwości, uprawnienia, role i komunikacja agent-agent | Orchestrator, Memory, Event Hub |
| `browser` | Nawigacja WWW, DOM, trwała sesja Chrome/Edge, izolacja kart i bariery logowania | Router, Integrations, Computer Use |
| `skills` | Komendy i procedury rozszerzające zachowanie systemu | Tools, Memory, Orchestrator |
| `memory` | Pamięć globalna i prywatna, pochodzenie, wersje i filtrowanie sekretów | Database, Agents |
| `tasks` | Trwała kolejka SQLite, worker, anulowanie, lease, artefakty i historia zdarzeń | Orchestrator, Event Hub, Repositories |
| `tools` | Rejestr narzędzi, schematy wejścia, dostępność i klasyfikacja źródeł | Moduły wykonawcze |
| `router` | Katalog modeli, dobór providerów, retry, fallback, cooldown i Free Pool | Gemini, OpenRouter, `agy` |
| `presentations` | Kontrakt `presentation_create`, silnik Python, preview, naprawy i akceptacja jakości | Tools, Documents, Media |
| `documents` | Odczyt, zapis, edycja i walidacja plików | Tools, lokalny filesystem |
| `media` | Obsługa audio/wideo/obrazu oraz wykrywanie dostępnych silników | Documents, Integrations |
| `integrations` | Połączenia z usługami i aplikacjami, np. Gemini Web / NotebookLM | Browser, Router |
| `scheduler` | Planowanie uruchomień w czasie | Tasks, Proactive |
| `proactive` | Reakcje na zdarzenia, deduplikacja i sugestie | Event Hub, Orchestrator |

### Wspólne mechanizmy (`shared`)

- **Event Hub:** trwałe zdarzenia, monotoniczne `seq`, SSE, bezpieczna projekcja danych.
- **Security:** sesje, autoryzacja, ochrona sekretów i reguły dostępu.
- **Desktop Control:** pojedynczy `DesktopControlArbiter`, Focus Guard, detekcja aktywności człowieka i Emergency Stop.
- **Providers / contracts:** wspólne typy i interfejsy integracyjne.
- **Database / repositories:** połączenie SQLite, migracje i implementacje repozytoriów.

Nie przenosić mechanizmu do `shared` tylko dlatego, że jest importowany w wielu miejscach. Najpierw ustalić jego właściciela domenowego i stabilny kontrakt.

## 4. Tryby sterowania komputerem

### 4.1 Computer Use — zadania autonomiczne

Przeznaczony do poleceń typu: utwórz aplikację, zmodyfikuj pliki, uruchom testy, otwórz program i sprawdź wynik.

- Wykorzystuje istniejący dispatcher i narzędzia `desk-mcp`.
- Działania GUI przechodzą przez `DesktopControlArbiter`, Focus Guard i autoryzację.
- Narzędzia lokalne, Browser, dokumenty i prezentacje nie uzyskują automatycznie lease pulpitu.
- Każda operacja ma lifecycle i kontrolę powtórzeń; wynik nie jest uznawany za poprawny bez wymaganej weryfikacji.

### 4.2 NEXUS Live — sesja ciągła

Tryb interaktywny: ciągłe audio, obserwacja ekranu, rozmowa, przerwania użytkownika, adnotacje i działania na żywo.

- Jedna zarządzana sesja LIVE; lokalny WebSocket na `127.0.0.1`.
- Polityka kosztowa `FREE_ONLY`; lokalne komponenty są preferowane.
- VAD, adapter `whisper.cpp` i Windows SAPI TTS; opcjonalny adapter Gemini Live.
- `liveBrainRouter` korzysta z istniejącego `routerCandidates`.
- `liveToolBridge` przekazuje działania do istniejących narzędzi; nie tworzy drugiego Computer Use.
- `liveOrchestratorHandoff` przekazuje kontekst do istniejącego Orchestratora.
- Okno LIVE, pasek Docka, menu tray i adnotacje należą do warstwy desktopowej/UI.

### 4.3 Współdzielenie pulpitu i przekazywanie kontekstu

Oba tryby korzystają z jednego arbitra i jednego zasobu `desktop`. Nie mogą równocześnie wykonywać mutujących akcji na tym samym pulpicie.

Przekazanie między trybami powinno przenosić:
- cel i ograniczenia zadania;
- wykonane działania oraz ich wyniki;
- aktualny stan aplikacji/okna;
- artefakty i ich lokalizacje;
- kroki oczekujące, stan anulowania i właściciela operacji.

Zgoda jest zakresowana do zadania. Lease jest odnawiany podczas aktywnej pracy i zwalniany po zakończeniu, błędzie, anulowaniu, timeout lub odzyskaniu kontroli przez użytkownika. Emergency Stop ma najwyższy priorytet.

## 5. Backend — przepływ i usługi

### 5.1 Start i API

- Backend nasłuchuje wyłącznie na `127.0.0.1:8787`.
- `server/index.ts` składa serwer HTTP, trasy, watchdogi i koordynatory.
- Główne obszary API: `/api/chat`, `/api/tasks`, `/api/agents`, `/api/orchestrator`, `/api/memory`, `/api/providers`, `/api/models`, `/api/router`, `/api/companion` i `/api/computer-use`.

### 5.2 Smart Router

1. Odczytuje konfigurację modelu i bota.
2. Wybiera kandydata z katalogu providerów.
3. Strumieniuje odpowiedź przez SSE.
4. Klasyfikuje błędy; nie ponawia ślepo błędów autoryzacji, walidacji ani niepewnych skutków ubocznych.
5. Stosuje cooldown, kontrolowany fallback i powrót do modelu podstawowego.
6. Free Pool wymaga `pricingInput === 0 && pricingOutput === 0`.

Providerzy: Gemini REST, OpenRouter REST i oficjalny lokalny CLI Antigravity (`agy`). Wywołania providerów są obserwowane również podczas retry i recovery.

### 5.3 Zadania w tle

- Jawne polecenia `@computer-use` bez załączników trafiają do istniejącej trwałej kolejki SQLite.
- `taskWorker` wykonuje zadania niezależnie od życia połączenia czatu/SSE.
- Idempotency key wiąże zgłoszenie z wiadomością asystenta.
- Lease może być ponowiony przed dispatch narzędzia; po możliwym rozpoczęciu skutku ubocznego automatyczne odtworzenie jest blokowane jako niepewne.
- Anulowanie i Emergency Stop są propagowane do aktywnego zadania.
- Załączniki nadal używają foreground chat; worker nie odtwarza jeszcze multimodalnych payloadów załączników.
- Same-task resume nie jest obecnie udostępnione.

### 5.4 Computer Use — bezpieczeństwo wykonania

- Tekstowe tagi narzędzi przechodzą parser, walidację schematu i uprawnień.
- Natywne wywołania funkcji providerów nie są dispatchowane bezpośrednio.
- Niekompletne/truncated payloady są blokowane; wyjątek dotyczy wyłącznie bezpiecznego domknięcia brakującego zewnętrznego separatora, gdy treść jest już jednym poprawnym obiektem JSON.
- `presentation_create` wymaga dokładnie jednego obiektu JSON i ma własną ścisłą ścieżkę parsowania.
- Diagnostyka nie zapisuje argumentów narzędzi.
- `loopRepeatGuard`, operation lifecycle i Emergency Stop ograniczają niebezpieczne powtórzenia.

## 6. Browser i trwała sesja Chrome

- `ChromeSessionManager` zarządza pojedynczą sesją Chrome/Edge w `data/NexusChromeProfile`, CDP na `127.0.0.1:9229`.
- `chromeCdpClient` używa wbudowanych API Node 24 (`fetch`, `WebSocket`); nie wymaga Playwright/Puppeteer.
- `chromeTabRegistry` wiąże zadania z kartami i serializuje operacje per target.
- Obsługiwane są: wykrywanie konfliktu `SingletonLock`, odzyskanie po restarcie, reconnect, odzyskanie URL po awarii i przerwanie przez `killSwitch`.
- `chromeAuthBarrier` wykrywa login/MFA/CAPTCHA i przekazuje sterowanie człowiekowi (`awaiting_human_auth`).
- NotebookLM i Gemini Web korzystają z zarządzanej sesji; `browser_open_url` i `browser_web_search` pozostają lokalnymi narzędziami Browser.

## 7. Prezentacje, dokumenty i media

### 7.1 Presentation Engine

- `presentationTools.ts` jest źródłem prawdy dla schematu narzędzia.
- Silnik Python tworzy plik, a backend wykonuje walidację OOXML, liczby slajdów, wymaganych efektów i Content QA.
- Preview renderuje slajdy do PNG; Visual QA raportuje rzeczywiście sprawdzone slajdy.
- `presentationQualityGate` wykonuje audyt layoutu/kontrastu i ograniczone, nieinwazyjne naprawy.
- `FULLY_VERIFIED` wymaga poprawnego pliku, zgodnej liczby slajdów, poprawnego Content QA, braku błędów layoutu i wizualnego sprawdzenia wszystkich oczekiwanych slajdów.
- Pominięte lub częściowo sprawdzone preview oznacza `PARTIALLY_COMPLETED`, a nie pełny sukces.

### 7.2 Dokumenty i pozostałe media

- Dokumenty korzystają z istniejących narzędzi Filesystem/Shell i dedykowanych edytorów/walidatorów.
- Video Editing może wykorzystywać FFmpeg/ffprobe i wykryte połączenie DaVinci Resolve.
- Obecność podglądu obrazu lub preview prezentacji nie oznacza dostępności usługi generowania obrazów.
- W opisie stanu bazowym Image Studio oraz pełny Audio & Voice nie są dostępne, jeśli odpowiedni silnik nie jest zarejestrowany. NEXUS LIVE ma osobny, ograniczony tor głosowy opisany w sekcji 4.2.

## 8. Frontend i Windows Companion

### Frontend

- Workspace botów, per-model/per-bot czaty, Model Catalog i konfiguracja AI.
- `ThinkingTimeline`, Markdown renderer i bloki kodu.
- Panel Orchestratora, historia czatów, pamięć i ustawienia Docka.
- Task Observability Center: timeline, agenci, providerzy, narzędzia, pliki/wyniki, błędy i historia uruchomień.
- Canvas Live Preview renderowany w sandboxowanym iframe.

### Windows Companion

- Jedna instancja Electron Docka z trayem i synchronizacją SSE.
- Bezpieczny `contextBridge` w preload; komunikacja z backendem przez uwierzytelniony localhost.
- Overlay sterowania pulpitem jest click-through i nie powinien przejmować fokusu.
- NEXUS LIVE ma osobne okno/pasek LIVE i adnotacje; nie tworzy drugiego Docka.
- Skróty systemowe mogą być niedostępne w środowiskach, w których Windows rezerwuje dany hotkey.

## 9. Przepływy danych

### 9.1 Chat

```text
Frontend
  → POST /api/chat (SSE)
  → chatRoute
  → kontekst agenta + Shared Agent Memory
  → Smart Router
  → Gemini | OpenRouter | Antigravity
  → strumień odpowiedzi
  → Frontend + Event Hub + Activity Watchdog
```

### 9.2 Delegowanie

```text
Użytkownik
  → nexus-orchestrator
  → plan / DAG
  → Agent Registry
  → zadania potomne / botDelegation
  → wyniki i weryfikacja
  → raport Orchestratora
```

Delegowanie ma limit głębokości `3` i wykrywanie cykli. Wątki botów pozostają odizolowane, a Shared Agent Memory jest globalna.

### 9.3 Computer Use

```text
Polecenie
  → Task Queue / Computer Use Loop
  → routing i odkrycie narzędzi
  → preflight / zgoda / Focus Guard
  → DesktopControlArbiter
  → desk-mcp
  → post-action verification
  → artefakt + wynik zadania + zdarzenia
```

### 9.4 NEXUS LIVE

```text
Mikrofon / ekran
  → Live Session
  → VAD + STT / Vision
  → liveBrainRouter
  → odpowiedź głosowa lub liveToolBridge
  → istniejące narzędzia / Arbiter
  → obserwacja wyniku i możliwość przerwania
```

## 10. Zdarzenia, obserwowalność i weryfikacja

- `eventHub` zapisuje uporządkowane zdarzenia w `activity_events` i udostępnia je przez SSE.
- Historia zadań jest stronicowana po sekwencji; reconnect odtwarza brakujące zdarzenia przed przejściem na live stream.
- Payloady obserwowalności nie zawierają surowych promptów, kluczy idempotencji ani argumentów narzędzi.
- UI scala zdarzenia po ID i korzysta z pollingu jako fallback.
- Nie pokazujemy sztucznego procentu postępu; procent jest wyświetlany tylko wtedy, gdy runtime dostarcza rzeczywistą miarę.
- Artefakt może mieć osobne stany: utworzony, strukturalnie zweryfikowany, preview wyrenderowany, wizualnie sprawdzony.

## 11. Dane, sekrety i trwałość

| Zasób | Lokalizacja / zasada |
|---|---|
| Główna baza (local) | `data/nexus.db`, SQLite WAL, gitignored |
| Baza w chmurze (cloud) | Neon PostgreSQL (`DATABASE_URL`), wymagana w trybie `cloud` lub `NEXUS_DB_DRIVER=postgres` |
| Zadania | Tabele `tasks`, `task_runs`, `task_artifacts`, `activity_events` |
| Sekrety (local) | `.nexus-secrets.enc.json` szyfrowany przez `.nexus-master.key`; backend only |
| Zmienne środowiskowe | `.env` (gitignored, szablon w `.env.example`), ładowane przy starcie przez `shared/config/loadEnv.ts` (`loadDotEnvFile` + `validateStartupEnv`) |
| Token Companion | `.nexus-companion.token` lub `NEXUS_API_TOKEN`; localhost auth |
| Stare ustawienia Routera | `.nexus-router-settings.json`, jednorazowy import do SQLite |
| Profil Chrome | `data/NexusChromeProfile`, sesja zarządzana lokalnie |
| Frontend cache | `localStorage` dla wyboru bota/modelu, motywu i legacy cache |

### Wymagane i opcjonalne zmienne środowiskowe (bez wartości)

- **Tryb i serwer:** `NODE_ENV`, `NEXUS_RUNTIME_MODE` (`local` | `cloud`), `PORT`, `NEXUS_API_PORT`, `NEXUS_FRONTEND_URL`, `NEXUS_ALLOWED_ORIGINS`, `NEXUS_ASSETS_DIR`.
- **Autoryzacja Cloud (wymagane gdy `NEXUS_RUNTIME_MODE=cloud`):** `NEXUS_ADMIN_PASSWORD`, `NEXUS_API_TOKEN`, `NEXUS_CRON_SECRET`.
- **PostgreSQL (wymagane gdy `NEXUS_RUNTIME_MODE=cloud` lub `NEXUS_DB_DRIVER=postgres`):** `DATABASE_URL`, `NEXUS_PG_POOL_MAX`, `NEXUS_PG_SSL_REJECT_UNAUTHORIZED`.
- **Object Storage (wymagane gdy `NEXUS_STORAGE_PROVIDER=r2`):** `NEXUS_STORAGE_PROVIDER` (`local` | `r2`), `R2_ACCOUNT_ID` lub `S3_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `S3_REGION`.
- **Dostawcy AI:** `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OLLAMA_BASE_URL`.

**Zakazy:** nie wysyłać sekretów do `localStorage`, nie zwracać ich w API, nie commitować `.env` ani kluczy, nie umieszczać `data/`, profili przeglądarki ani sekretów w repozytorium/paczkach kontekstowych.

### Shared Agent Memory

- Globalna pamięć jest przechowywana w `agent_memory_entries` i `agent_memory_settings`.
- Limit aktywnego kontekstu: `4000` znaków.
- Pamięć nie jest przypisana do `botId` ani `modelId`; jest wstrzykiwana do promptów czatu i zadań.
- Pamięć prywatna agenta jest odrębnym mechanizmem/repozytorium.

## 12. Providerzy i możliwości

| Provider / silnik | Rola | Uwagi |
|---|---|---|
| Gemini REST | model tekstowy/multimodalny | wymaga skonfigurowanego klucza API |
| OpenRouter REST | katalog i routing modeli | Free Pool sprawdza rzeczywistą cenę wejścia i wyjścia |
| Antigravity CLI (`agy`) | lokalny provider | oficjalny CLI, status/model list/runtime stream |
| `whisper.cpp` | lokalne STT w NEXUS LIVE | adapter LIVE |
| Windows SAPI | lokalne TTS w NEXUS LIVE | adapter LIVE |
| Gemini Live | opcjonalny adapter LIVE | używany tylko przy dostępności/konfiguracji |
| FFmpeg / ffprobe | analiza i obróbka wideo | wykrywane w runtime |
| DaVinci Resolve | opcjonalny montaż wideo | scripting API nie jest zakładane dla każdej edycji |

## 13. Ograniczenia i świadomie niezaimplementowane elementy

- Zadania z załącznikami nie są jeszcze odtwarzane przez background worker.
- Wznowienie tego samego zadania po terminalnym zakończeniu nie jest udostępnione jako pełny workflow.
- `PAUSED` istnieje jako faza, ale nie każda pauza kontroli pulpitu jest automatycznie utrwalana.
- Brak zarejestrowanego silnika generowania obrazów.
- Brak pełnego, uniwersalnego silnika generowania audio/wideo.
- Działanie hotkeyów i zrzutów ekranu zależy od ograniczeń Windows, Electron i dostawcy `desk-mcp`.

## 14. Reguły zmian architektury

1. Przed przenoszeniem plików prześledzić importy, dynamiczne ładowanie, rejestracje narzędzi/zdarzeń, IPC, konfigurację i skrypty.
2. Każdy moduł ma jednego właściciela; współdzielone API powinno być jawne.
3. Nie tworzyć drugiego routera, Orchestratora, task queue, Event Hub, pamięci ani Computer Use.
4. Nie przenosić sekretów, bazy, profilu Chrome ani danych użytkownika do kodu modułu.
5. Zmiany zachowują dotychczasowe API, uprawnienia, anulowanie, Focus Guard i Emergency Stop.
6. Nowe/zmieniane pliki `.ts`, `.tsx`, `.js` powinny mieć maksymalnie 300 linii; większą odpowiedzialność dzielić na logiczne moduły, bez mechanicznego cięcia.
7. Po zmianie struktury aktualizować tę mapę, kontrakty i cache-busting zasobów przeglądarkowych.
8. Testować: testy modułu, integrację z zależnościami, typecheck, build i rzeczywisty E2E tam, gdzie zmiana dotyczy GUI.

## 15. Indeks implementacji, entrypointy i etap projektu

- **Aktualny etap projektu:** NEXUS v1.1.0+ (tryb `local` z SQLite + Electron Companion oraz tryb `cloud` z Neon PostgreSQL, Cloudflare R2 / S3 i walidacją `.env` przy starcie).
- **Główne entrypointy:**
  - Backend API + WebSocket: `apps/backend/index.ts` (279 linii)
  - Frontend React SPA: `apps/frontend/src/main.tsx` (14 linii) → `apps/frontend/src/App.tsx` (300 linii)
  - Desktop Companion (Electron): `apps/desktop/main.cjs` (60 linii)
- **Zasada limitu linii:** wszystkie nowe i modyfikowane pliki źródłowe muszą mieć `<= 300` linii.

| Obszar | Kluczowe pliki (z liczbą linii) | Rola |
|---|---|---|
| Backend host & lifecycle | `apps/backend/index.ts` (279), `apps/backend/serverLifecycle.ts` (95), `apps/backend/httpSecurity.ts` (149), `apps/backend/staticAssets.ts` (67) | Serwer HTTP, CORS/security headers, graceful shutdown, statyczny frontend |
| Backend routes | `apps/backend/routes/*.ts` (29 plików, m.in. `chatRoute.ts` 292, `taskRoutes.ts` 299, `computerUseRoutes.ts` 300, `keyRoutes.ts` 124) | Endpointy REST/SSE dla czatu, zadań, kluczy, orchestracji, pamięci i CU |
| Konfiguracja i `.env` | `shared/config/loadEnv.ts` (68), `shared/config/runtimeMode.ts` (114) | Ładowanie `.env` przy starcie i walidacja wymaganych zmiennych |
| Bezpieczeństwo | `shared/security/cloudAuth.ts` (225), `shared/security/sessionAuth.ts` (163), `shared/security/companionAuth.ts` (71), `shared/security/secretRedaction.ts` (54), `shared/security/processEnv.ts` (42), `shared/security/secretsCrypto.ts` (202) | Autoryzacja local/cloud, redakcja sekretów, szyfrowanie sejfu lokalnego |
| Database / repositories | `shared/database/db/*.ts`, `shared/database/repositories/*.ts`, `shared/database/cloud/*.ts` (`pgPool.ts` 130, `cloudDatabase.ts` 41) | SQLite WAL, Neon PostgreSQL, migracje i repozytoria |
| Storage | `shared/storage/objectStorage.ts` (264) | Lokalny FS oraz S3/R2 object storage |
| Event Hub / runtime | `shared/event-hub/eventHub.ts`, `shared/event-hub/activityWatchdog.ts` | Zdarzenia trwałe, SSE i watchdog |
| Smart Router / providers | `modules/router/*.ts`, `shared/providers/*.ts`, `shared/security/keyRotation.ts` (123) | Katalog modeli, fallback, cooldown, Gemini/OpenRouter/Groq/`agy` |
| Computer Use & Browser | `modules/computer-use/*.ts`, `modules/browser/*.ts`, `modules/tools/*.ts` | Sterowanie pulpitem (`desk-mcp`), Focus Guard, sesja Chrome CDP |
| Orchestrator / agents / tasks | `modules/orchestrator/*.ts`, `modules/agents/*.ts`, `modules/tasks/*.ts` | Planowanie DAG, delegowanie, trwała kolejka zadań |
| Presentations / Media / Docs | `modules/presentations/*.ts`, `modules/documents/*.ts`, `modules/media/**`, `scripts/presentation_engine.py` | Generowanie i weryfikacja prezentacji, dokumentów i mediów |
| NEXUS LIVE | `modules/nexus-live/*.ts`, `apps/desktop/liveWindow.cjs` (217), `apps/frontend/src/components/live/` | Sesja głosowo-wizyjna LIVE, VAD/STT/TTS, WebSocket |
| Frontend | `apps/frontend/src/App.tsx` (300), `apps/frontend/src/components/**`, `apps/frontend/src/hooks/**`, `apps/frontend/src/utils/**` | Interfejs workspace, czat, ustawienia, obserwowalność zadań |
| Windows Companion | `apps/desktop/main.cjs` (60), `apps/desktop/backendClient.cjs` (249), `apps/desktop/dockIpc.cjs` (293), `apps/desktop/overlayController.cjs` (288) | Dock Electron, tray, overlay, auto-updater |
