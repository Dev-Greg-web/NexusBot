# NEXUS — Task Observability Center

## Zakres

Rozszerzenie wykorzystuje istniejącą kolejkę `tasks`, tabele `task_runs` i `task_artifacts`, Event Hub/SSE oraz rejestr agentów. Nie dodano drugiej kolejki ani osobnego rejestru agentów. Identyfikatory tasków i runów pozostają bez zmian.

## Diagnoza przed zmianami

Ścieżka wykonania prowadziła z `useBotChat` przez `POST /api/tasks`, SQLite i `taskWorker` do `routeChatStream`, `runComputerUseLoop` oraz zarejestrowanych narzędzi. Historia tasków była odczytywana z SQLite, ale UI pokazywał głównie banner z fazą i anulowaniem.

- `task.phase` zapisywał fazę, lecz bez kontekstu próby providera, narzędzia lub wyniku.
- `activity_events` miało globalny limit 500 rekordów; SSE odtwarzało tylko ostatnie 100 i mogło zgubić zdarzenia powstałe podczas replayu.
- `task_runs` przechowywało końcowy status i błąd, lecz bez osi czasu prób providera. W historycznych rekordach wymienionych poniżej `provider_id` i `model_id` są puste.
- Computer Use zapisywał część operacji w `computer_use_logs`, lecz UI nie pokazywał ich przy zadaniu; pełne argumenty narzędzi nie powinny trafiać do nowego widoku.
- Relacje zadań podrzędnych istniały w SQLite, ale nie były przedstawione jako faktyczne drzewo uczestników.
- Historyczny `task.failed` miał tekst błędu, ale nie gwarantował kodu, fazy, providera, runu ani stanu skutków ubocznych.
- Historyczne zdarzenia lifecycle zawierały pełny obiekt taska, w tym prompt, payload kontekstu i klucz idempotencji.

### Rekordy wskazane w zleceniu

Rekordy były dostępne podczas audytu. Są to osobne taski; nie łączę ich w jeden workflow.

| taskId | status i próby | zapisany wynik |
| --- | --- | --- |
| `task-1798142175240-yjjsv` | `cancelled`; runy `run-1798142175978-jhtgr` i `run-1798142303911-sw712` | Pierwszy run zakończył się timeoutem Gemini po 120 s. Drugi został anulowany. Pola providera/modelu runów były puste; nie było śladu dispatchu Computer Use. |
| `task-1798142573721-aw1so` | `failed`; runy `run-1798142575157-wvffd`, `run-1798142585706-whb3o`, `run-1798142597878-cfpix` | Pierwsze dwa błędy: brak skonfigurowanego klucza OpenRouter albo klucze w cooldown/invalid. Ostatni błąd: `presentation_create` odrzucone przez dodatkowe znaki JSON przy pozycji 25049. `task_runs` nie utrwalił providera/modelu; rekord miał oznaczony dispatch narzędzia. |
| `task-1798142598934-v9fxb` | `failed`; run `run-1798142792010-znl6w` | Oryginalny błąd: brak zamykającego tagu Computer Use. Pola providera/modelu runu były puste; rekord miał oznaczony dispatch narzędzia. |

W historycznych logach taska `...aw1so` widać zakończone wyszukiwania `browser_web_search`; dla tych starych wywołań nie było osobnych, trwałych zdarzeń start/koniec. Obecny endpoint statusu pokazywał Gemini i OpenRouter jako skonfigurowane/połączone, a Antigravity jako niepołączony. To stan bieżący, a nie dowód dostępności klucza podczas dawnych prób.

## Zmiany

- Dodano migrację SQLite `0014` dla URI, rozmiaru, stanu weryfikacji i narzędzia artefaktu oraz indeksu historii tasków.
- Historia zdarzeń taska nie podlega globalnemu limitowi 500 zdarzeń Docka. Endpoint szczegółów obsługuje paginację po sekwencji; SSE odtwarza strony i buforuje live events w czasie replayu.
- Każde faktyczne wywołanie kandydata providera zapisuje start, koniec/status, czas, model, attempt, finish reason, kategorię błędu, HTTP status i bezpieczny opis. Fallback i recovery są osobnymi zdarzeniami.
- Narzędzia Computer Use zapisują start/koniec/błąd, nazwę, bezpieczne streszczenie, agenta, run i czas. Argumenty nie są kopiowane do historii obserwowalności.
- Pliki z faktycznie zapisanych operacji są powiązane z istniejącym runem i taskiem; API podaje ścieżkę, rozmiar, narzędzie i weryfikację.
- Błąd końcowy zachowuje oryginalny bezpieczny komunikat, kod lub `UNKNOWN_FAILURE`, fazę, narzędzie, provider/model, execution/run, retry i stan skutków ubocznych. Błędy runów zapisują provider/model również przy porażce.
- Task lifecycle eventy przechowują bezpieczny skrót bez promptu, wewnętrznego payloadu i klucza idempotencji. API oraz SSE stosują projekcję również do starych wierszy i normalizują historyczne typy `provider_attempt`/`fallback`.
- Emergency Stop emituje zdarzenie powiązane z aktywnym taskiem; szczegóły pokazują, że skutki uboczne mogły wystąpić.
- UI ma centrum zadań z filtrami, aktualizacją SSE i polling fallback. Szczegóły zawierają siedem kart: Przebieg, Agenci, Providery, Narzędzia, Wyniki i pliki, Błędy, Historia prób. Drzewo agentów pokazuje wyłącznie uczestników utworzonych przez runtime. Nie ma sztucznych procentów postępu.
- Bezpieczne ponowienie jest obliczane z zapisanego dispatchu narzędzia. Runtime nie oferuje jeszcze wznowienia tego samego taska; UI wyjaśnia ten limit zamiast udawać, że task został wznowiony.

## Zmienione pliki

- Backend i trwałość: `server/db/migrationSqlV2.ts`, `server/repositories/taskInterfaces.ts`, `server/repositories/sqliteTaskRepo.ts`, `server/repositories/sqliteTaskArtifactRepo.ts`, `server/repositories/taskRowMappers.ts`, `server/repositories/activityRepo.ts`, `server/repositories/companionSettingsRepo.ts`.
- Runtime: `server/runtime/eventHub.ts`, `server/runtime/taskObservability.ts`, `server/runtime/providerAttemptObserver.ts`, `server/runtime/taskWorkerExecution.ts`, `server/runtime/taskWorkerMessages.ts`, `server/runtime/proactiveEngine.ts`, `server/router.ts`, `server/providers/providerRecovery.ts`, `server/computer-use/computerUseLoop.ts`.
- API i UI: `server/routes/taskRoutes.ts`, `src/types/ai.ts`, `src/types/taskObservability.ts`, `src/utils/taskObservabilityApi.ts`, `src/components/TaskContextBanner.tsx`, `src/components/BotWorkspace.tsx`, `src/components/tasks/TaskObservabilityCenter.tsx`, `src/components/tasks/TaskObservabilityDetail.tsx`, `src/components/tasks/TaskObservabilityPanelsA.tsx`, `src/components/tasks/TaskObservabilityPanelsB.tsx`, `src/components/tasks/TaskObservabilityPanelsC.tsx`.
- Testy i dokumentacja: `server/__tests__/taskObservability.test.ts`, `server/__tests__/db.test.ts`, `server/__tests__/regression.test.ts`, `src/__tests__/taskObservabilityApi.test.ts`, `ARCHITECTURE.md`.

## Widoki

Przycisk „Centrum zadań” w nagłówku otwiera listę tasków z filtrami statusu, aktualnym etapem, czasem trwania, ostatnią aktywnością, ORCHESTRATOREM i liczbą aktywnych uczestników. Kliknięcie taska otwiera szczegóły. Timeline przedstawia zapisane zdarzenia chronologicznie; karty Providery i Narzędzia grupują rzeczywiste próby; Wyniki i pliki pokazują dane zapisanych artefaktów; Błędy pokazują kod, fazę, provider/model, execution ID, retry i skutki uboczne. Panel zachowuje wygląd istniejącego NEXUS-a.

## Testy i live E2E

- `npm run typecheck:server`: **PASS**.
- `npm run build`: **PASS**; Vite zgłasza istniejący rozmiar głównego chunka powyżej 500 kB.
- `git diff --check`: **PASS**; Git wypisuje tylko ostrzeżenia o konwersji LF/CRLF.
- Pełny Vitest: **PASS — 60 plików, 404 testy** (`npx vitest run --maxWorkers=1 --testTimeout=30000`). Limit został podany tylko do tego uruchomienia, bez zmiany konfiguracji projektu.
- Live E2E przez istniejący UI: **PASS** — task `task-1798146868915-2axo0`, run `run-1798146869466-qdtam`, ORCHESTRATOR, Gemini `gemini-3.5-flash`, jedna zakończona próba providera. Narzędzia `fs_write_file` i `fs_read_file` zakończyły się poprawnie. Utworzono `D:/FullStackRoad/NexusBot/tmp/task-observability-live-e2e-final.txt` (48 B), weryfikacja wyniku `PASSED`, task `COMPLETED`. Zamknąłem kartę, otworzyłem NEXUS ponownie i odtworzyłem pełną timeline, provider, narzędzia, artefakt oraz wynik.

Pierwszy przebieg testowy (`task-1798145570677-dzeqh`) został przerwany przez restart dev backendu podczas poprawki kodu. Po zapisie pliku task zakończył się kontrolowanym błędem `Worker lease expired after a tool dispatch may have started; automatic replay was blocked to avoid duplicate side effects.` Potwierdził on trwałość zapisu pliku i zachowanie historii błędu; końcowy E2E powyżej wykonano już po zakończeniu zmian i zakończył się poprawnie.

## Ograniczenia

- Dawnych prób providera nie da się odtworzyć z precyzją start/koniec, bo takich danych nie zapisano. Nowe próby będą kompletne.
- Starsze wiersze `activity_events` pozostają w SQLite; API obserwowalności i SSE ukrywają w nich prompt, klucz idempotencji i wewnętrzny payload taska.
- Retry pojedynczego runu działa według istniejącego worker policy. UI nie oferuje ręcznego wznowienia tego samego taska.
- Taski z załącznikami nadal korzystają z istniejącej ścieżki foreground, ponieważ background worker nie odtwarza jeszcze payloadu multimodalnego.
