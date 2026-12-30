# NEXUS — Multi-Agent Orchestration & Workflow Reliability Report

## 1. Architektura i diagram przepływu

Rozbudowano istniejący system `orchestrationEngine.ts` + `SqliteTaskRepository` + `eventHub.ts` bez tworzenia równoległej kolejki zadań. Jedynym źródłem prawdy dla planów, zależności i zadań pozostaje SQLite (`orchestration_plans` + `tasks`).

```mermaid
flowchart LR
    P["PLANNING"] -->|"validateWorkflowPlan + createOrchestrationPlan"| R["READY"]
    R --> RUN["RUNNING (DAG, równoległe tylko non-GUI)"]
    RUN -->|"błąd przejściowy (max 2 retry)"| REC["RECOVERING"]
    REC --> RUN
    RUN -->|"zależności w toku"| W["WAITING"]
    W --> RUN
    RUN -->|"wszystkie kroki gotowe"| V["VERIFYING"]
    V -->|"wszystkie verified + expectedOutputs"| C["COMPLETED"]
    V -->|"brak/błąd weryfikacji"| F["FAILED"]
    RUN -->|"DESK_MCP_DISCONNECTED / deadline / błąd krytyczny"| F
    RUN -->|"AbortSignal / Emergency Stop"| X["CANCELLED"]
```

## 2. Zmienione / dodane pliki

| Plik | Linie | Zakres zmian |
| --- | ---: | --- |
| `server/runtime/orchestrationEngine.ts` | — | Rozszerzono `PlanStepInput` (`module`, `inputs`, `expectedOutputs`, `parallelSafe`, `maxRetries`) oraz `createOrchestrationPlan` (`goal`, `successCriteria`, `deadlineMs`) z pełną wsteczną kompatybilnością i zapisem w `plan_json` / `tasks.payload`. |
| `server/runtime/workflowOrchestrator.ts` | 322 | Nowy moduł nad istniejącym `orchestrationEngine.ts`: ujednolicone 9 stanów (`PLANNING`, `READY`, `RUNNING`, `WAITING`, `RECOVERING`, `VERIFYING`, `COMPLETED`, `FAILED`, `CANCELLED`), `validateWorkflowPlan` (cel, kryteria sukcesu, deadline, wykrywanie cykli DAG), `resolveWorkflowState` (wyliczane bezpośrednio z SQLite), `executeWorkflowPlan` (bezpieczna równoległość non-GUI, ścisła serializacja `computer_use`/`davinci_resolve`, przekazywanie wyników między modułami, walidacja `ok`/`output`/`verified`/`expectedOutputs`, kontrolowany retry, blokada duplikatów `startedKeys`, obsługa `AbortSignal`/`killSwitch`/`DESK_MCP_DISCONNECTED`, zdarzenia `agent.working`/`agent.completed`/`agent.failed` dla Docka). *(Uwaga: 322 linie — nieznacznie ponad konwencję 300 linii.)* |
| `server/__tests__/multiAgentWorkflowOrchestration.test.ts` | — | 7 testów regresyjnych obejmujących prosty i wielomodułowy workflow, zależności, cykl DAG, równoległość vs serializację GUI, recovery (`RECOVERING`), brak rezultatu / niezweryfikowany rezultat (blokada fałszywego `COMPLETED`), utratę Desk-MCP, anulowanie oraz `resolveWorkflowState` (`VERIFYING`). |
| `ARCHITECTURE.md` | — | Dodano wpis `server/runtime/workflowOrchestrator.ts`. |

## 3. Gwarancje i ochrona

- **Brak fałszywego `COMPLETED`**: `COMPLETED` jest osiągalne wyłącznie wtedy, gdy każdy krok ma `ok === true`, niepusty `output`, `verified === true` oraz wszystkie `expectedOutputs`. Stan `completed` w tabeli `tasks` bez `verified === true` zwraca `VERIFYING`, nie `COMPLETED`.
- **Równoległość i wyścigi**: moduły nie-GUI (`parallelSafe !== false`) mogą działać równolegle w ramach tej samej fali DAG; moduły pulpitu (`computer_use`, `davinci_resolve`) są ściśle serializowane.
- **Ochrona przed duplikatami i pętlami**: `startedKeys` blokuje ponowne uruchomienie tego samego kroku, DFS wykrywa cykle przed zapisem do DB, a liczba prób naprawczych jest ograniczona (`maxRetries <= 2`).
- **Utrata Desk-MCP i Emergency Stop**: `DESK_MCP_DISCONNECTED`, `EMERGENCY_STOP_ACTIVE` i `AbortSignal` przerywają pętlę natychmiast bez ślepego ponawiania.
- **Dock**: rzeczywiste przejścia stanów są emitowane przez `eventHub.ts` (`agent.working` / `agent.completed` / `agent.failed`).

## 4. Wyniki testów i weryfikacji

1. Pełny przebieg Vitest (`npx vitest run --testTimeout=60000`): **52/53 plików, 371/372 testów PASS** (jedyny błąd czasowy: `presentationJsonSerialization.test.ts` przekroczył swój lokalny timeout 30 s pod obciążeniem 53 równoległych plików; oraz błąd TS `taskRepo.markVerified(taskId, true)` → `taskRepo.markVerified(taskId)`).
2. Po poprawce wywołania `taskRepo.markVerified(taskId)`:
   - `npx vitest run server/__tests__/multiAgentWorkflowOrchestration.test.ts server/__tests__/presentationJsonSerialization.test.ts`: **2/2 plików, 15/15 testów PASS** (exit `0`).
   - `npm run typecheck:server`: **PASS** (exit `0`).
   - `npm run build`: **PASS** (exit `0`, zbudowano w `3.43s`).

## 5. Ograniczenia

- `workflowOrchestrator.ts` liczy `322` linie (nieznacznie ponad konwencję `300` linii).
- `executeWorkflowPlan` przechowuje tymczasową mapę wyników `results` i `stateHistory` w pamięci wykonania (zadania, plany, zależności i statusy `verified` są persystowane w SQLite).
- Testy nie obejmują wielogodzinnego przebiegu LIVE E2E z rzeczywistym DaVinci Resolve i zewnętrznymi API (nie deklarowane jako PASS).
