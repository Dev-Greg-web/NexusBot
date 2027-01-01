# AGENTS.md — Mapa projektu NEXUS (`public-v1`)

Ten plik jest zwięzłym przewodnikiem dla agentów AI pracujących w `D:\FullStackRoad\NexusBot`.
Nie skanuj całego repozytorium — najpierw sprawdź poniższego jedynego właściciela warstwy.

## Jedyny właściciel każdej warstwy

| Warstwa | Jedyny właściciel / ścieżka |
| --- | --- |
| **Backend HTTP & auth gate** | `apps/backend/index.ts`, `apps/backend/httpSecurity.ts`, `apps/backend/routes/*` |
| **Router LLM (Smart Router)** | `modules/router/router.ts`, `modules/router/routerCandidates.ts`, `modules/router/providerHealthRanker.ts`, `modules/router/routerState.ts` |
| **Limity i priorytet `agy`** | `modules/router/agyQuotaTracker.ts`, adapter CLI: `shared/providers/antigravity.ts` |
| **Sekrety & rotacja kluczy** | `shared/security/secrets.ts`, `shared/security/secretsCrypto.ts`, `shared/security/keyRotation.ts` |
| **Redakcja sekretów & ENV** | `shared/security/secretRedaction.ts`, `shared/security/processEnv.ts`, `shared/security/cloudAuth.ts` |
| **Konfiguracja & Dual-Mode** | `shared/config/runtimeMode.ts` (`local` \| `cloud`), `shared/config/loadEnv.ts` |
| **Baza danych (SQLite / PG)** | `shared/database/db/connection.ts`, `shared/database/db/migrations.ts`, `shared/database/cloud/cloudDatabase.ts`, `shared/database/repositories/*` |
| **Storage (local / S3 / R2)** | `shared/storage/objectStorage.ts` |
| **Frontend API client** | `apps/frontend/src/utils/apiClient.ts`, `apps/frontend/src/utils/api.ts`, `apps/frontend/src/utils/*Api.ts` |
| **Frontend UI ustawień** | `apps/frontend/src/components/settings/` (`SettingsModal.tsx`, `ProviderCard.tsx`, `ProviderKeyList.tsx`, `AgyQuotaCard.tsx`) |
| **NEXUS Live (WS + głos)** | `modules/nexus-live/` (`liveWsServer.ts`, `liveGeminiBridge.ts`, `liveToolBrain.ts`, `voiceLockService.ts`, `voiceprintStore.ts`) |
| **Desktop Win32 / `koffi`** | `modules/desktop/` (`windowsDirectControl.ts`, `windowLayoutActions.ts`, `browserOfflineActions.ts`), `apps/desktop/` |
| **App Studio** | `apps/frontend/src/components/app-studio/AppStudioWorkspace.tsx`, `apps/backend/routes/appStudioRoutes.ts` |
| **Misje & Scheduler** | `modules/missions/` (`persistentMissionRunner.ts`, `persistentMissionExecutor.ts`), `modules/scheduler/scheduler.ts` |
| **Workflows & Approvals** | `modules/workflows/` (`workflowEngine.ts`, `workflowAgentNode.ts`, `workflowRoutes.ts`), `modules/approvals/` |
| **Artefakty / Dokumenty / PPTX** | `modules/artifacts/`, `modules/documents/`, `modules/presentations/`, `shared/utils/zipReader.ts` |
| **Presety i kontrakty współdzielone** | `shared/contracts/`, `shared/motion/videoStylePresets.ts`, `shared/providers/deprecatedModels.ts`, `shared/utils/pythonBin.ts` |

## Szybka checklista pracy

1. **Nie uruchamiaj subagentów**, gdy znasz dokładną ścieżkę pliku — czytaj i edytuj bezpośrednio (z `StartLine`/`EndLine` dla większych plików).
2. **W trakcie pracy** uruchamiaj wyłącznie szybkie sprawdzenia (~20 s):
   - `npm run check:arch` — granice warstw, limity linii, surowe `fetch`, rozszerzenia `.ts` (< 2 s, 0 tokenów),
   - `npm run typecheck:server` — typy backendu,
   - `npm run test:smoke` — 28 kluczowych testów rdzenia i bezpieczeństwa (~15–25 s).
3. **Przed pushem / na koniec zadania**:
   - `npm run verify:full` — pełny Playwright E2E (14 bazowych + 6 modularnych suitów w `scripts/verify-suites/`),
   - `npm run test:quick` — szeroki profil regresji bez najcięższych testów E2E,
   - `npm run build && npm run build:server` — przy zmianach w `apps/frontend` lub bundlu backendu,
   - `npm run doctor` (lub `npm run doctor -- --live`) — diagnostyka lokalnego środowiska.
4. Szybkie E2E w pętli: `npm run verify:real` (14/14 w ~16 s). Pełny `npm run test:fast` zostaw na kamienie milowe / przed releasem.

## Twarde zakazy

- **Limit `≤ 300` linii** dla każdego nowego i modyfikowanego pliku `.ts`, `.tsx`, `.js`, `.cjs` (wydzielaj helpery zamiast rozbudowywać plik).
- **Zero surowego `fetch('/api/...')`** w `apps/frontend/src/` poza `apiClient.ts` — używaj wyłącznie `apiFetch` / `*Api.ts`.
- **Zero importów z `modules/`** wewnątrz `apps/frontend/src/` — współdzielone typy/stałe trzymaj w `shared/`.
- **Zero GPL i kopiowania z zewnętrznych repozytoriów** — wyłącznie własny, czysty kod.
- **Nie przełączaj brancha Gita** (zostań na `public-v1`).
- **Nie wyciekaj sekretów** — nigdy nie loguj ani nie zwracaj pełnych kluczy API do UI.
- **Dual-mode (`local` \| `cloud`)**: funkcje lokalne (`agy`, `koffi`, `mcp_stdio`, `ffmpeg`) w trybie `cloud` zwracają `503 unavailable_in_cloud`.
- **Rozszerzenia ESM**: względne importy backendowe muszą kończyć się na `.ts`.
- **PowerShell 5.1**: nie używaj `&&` / `||` w shellu Windows (używaj `;` oraz `if ($LASTEXITCODE -eq 0)`).

## Kluczowe komendy

```text
npm run dev:all          # frontend + backend jednocześnie
npm run check:arch       # audyt architektury (< 2 s, 0 tokenów)
npm run typecheck:server # sprawdzenie typów serwera (tsc)
npm run test:smoke       # 28 kluczowych testów rdzenia i bezpieczeństwa (~20 s)
npm run test:quick       # szybki zestaw testów jednostkowych
npm run test:fast        # szeroki zestaw (bez prezentacji/acceptance gate)
npm run verify:real      # szybki E2E Playwright (14/14 w ~16 s)
npm run verify:full      # pełny modularny E2E Playwright (+6 suitów, raport JSON)
npm run doctor           # szybka diagnostyka środowiska (dodaj -- --live dla testu TTS/Gemini)
npm run build            # build frontendu (Vite)
npm run build:server     # bundle backendu (esbuild -> dist-server/index.mjs)
```

- **Przeglądarka / Testy E2E:** Do testów UI używaj wyłącznie izolowanego headless Chromium (`npm run verify:real` / `npm run verify:full`). NIE otwieraj kart w Chrome użytkownika i NIGDY nie zamykaj kart (Ctrl+W / close_tab) w oknie użytkownika.
