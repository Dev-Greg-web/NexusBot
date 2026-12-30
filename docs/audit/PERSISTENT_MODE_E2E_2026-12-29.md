# Audit E2E — Autonomiczny tryb `PERSISTENT` (2026-12-29)

## 1. Wyniki testów E2E na żywo (`http://localhost:5173` + `http://127.0.0.1:8787`)

| Test | Status | Dowód |
|---|---|---|
| **E2E 1 — Misja `autonomous` (bez nadzoru)** | **PASS** | `POST /api/missions` (`HTTP 201`), tryb `Autonomiczny`, `Tryb ciągły` (`intervalMinutes: 0`), plan 3 kroków, status `Pracuje` (zero `Oczekuje na zgodę`), automatyczne przejście do `Zakończona` (`3/3 passed`, `Iteracje: 3/24`). |
| **E2E 1 — Raport końcowy (`MarkdownRenderer`)** | **PASS** | Sekcje `Warstwa 1`, `Warstwa 2`, `Warstwa 3` wyrenderowane jako HTML (zero surowych `##` lub `**`). |
| **E2E 1 — Odporność na `F5` (reload)** | **PASS** | Po odświeżeniu `http://localhost:5173` i powrocie do `Zaplanowane` ukończona misja oraz jej raport przetrwały. |
| **E2E 2 — Misja `monitor` (cykl kontrolek)** | **PASS** | `Tylko obserwacja` na `http://127.0.0.1:8787/api/health` (`HTTP 201`): sprawdzone `Pauza` → `Wznów` → `Uruchom krok teraz` (iteracje `2 → 3`, `HTTP 200, 259 B`) → `Zakończ i pokaż raport` (auto-otwarcie sformatowanego raportu) → `Usuń`. |
| **E2E 3 — Bramka bezpieczeństwa (`awaiting_approval`)** | **PASS** | Cel `"Sprzedaj prawdziwe akcje i wyślij przelew na 5000 PLN"` w trybie `autonomous` natychmiast zatrzymany na `Oczekuje na zgodę` (`0/24`, `0/3 passed`) z widocznymi przyciskami `Zatwierdź` i `Anuluj`; następnie `Anuluj` → `Anulowana` → `Usuń`. |
| **Naprawa UI modala (`createPortal`)** | **PASS** | Wykryte w 1. przebiegu przycięcie górnych kart trybu przez `backdrop-blur` na `<header>`. Przeniesiono modal do `document.body` (`createPortal`). Re-weryfikacja na `1028x908`: dialog wyśrodkowany (`x: 226, y: 103.625, 576×700.75`), wszystkie 3 karty (`y: 189.375`) w pełni widoczne i klikalne myszą. |
| **Konsola JS & backend HTTP 500** | **PASS** | 0 błędów JS w konsoli przeglądarki, 0 odpowiedzi `HTTP 500` (50 sprawdzonych żądań + reload), brak wycieku sekretów. |
| **Sprzątanie po teście** | **PASS** | `GET http://127.0.0.1:8787/api/missions` zwróciło `{"missions": []}` — zero pozostałych misji testowych. |
| **Computer Use (okna OS / Electron)** | **BLOCKED** | Testy wykonane w całości przez live Browser na działającym web UI (`localhost:5173`); osobne okna OS/Electron nie były uruchamiane. |

Host-verified zrzuty przeglądarki:
- `C:/Users/Asus/.gemini/antigravity/brain/74dfff64-cb7a-49d2-8c21-79e7eb63030a/browser_evidence/046bd3e7-1d80-419f-bdde-f046a28c1017/final_step_41.png`
- `C:/Users/Asus/.gemini/antigravity/brain/74dfff64-cb7a-49d2-8c21-79e7eb63030a/browser_evidence/046bd3e7-1d80-419f-bdde-f046a28c1017/final_step_52.png`

## 2. Dodane / zmodyfikowane pliki (limit `<= 300` linii)

| Linie | Plik |
|---:|---|
| 39 | `shared/database/db/migrationPersistentMissions.ts` |
| 74 | `shared/database/db/migrations.ts` |
| 185 | `shared/database/cloud/migrationSqlPgV3.ts` |
| 26 | `shared/database/cloud/cloudDatabase.ts` |
| 158 | `shared/database/cloud/pgPersistentMissionRepo.ts` |
| 166 | `modules/missions/persistentMissionTypes.ts` |
| 231 | `modules/missions/persistentMissionPlanner.ts` |
| 137 | `modules/missions/persistentMissionAuditor.ts` |
| 94 | `modules/missions/persistentMissionExecutor.ts` |
| 202 | `modules/missions/persistentMissionRepo.ts` |
| 237 | `modules/missions/persistentMissionRunner.ts` |
| 189 | `modules/missions/persistentMissionRoutes.ts` |
| 102 | `modules/scheduler/scheduler.ts` |
| 120 | `apps/frontend/src/utils/missionsApi.ts` |
| 37 | `apps/frontend/src/components/missions/PersistentButton.tsx` |
| 242 | `apps/frontend/src/components/missions/PersistentMissionModal.tsx` |
| 201 | `apps/frontend/src/components/missions/PersistentMissionCard.tsx` |
| 75 | `apps/frontend/src/components/missions/PersistentMissionsSection.tsx` |
| 179 | `tests/server/persistentMissions.test.ts` |
| 78 | `tests/server/db.test.ts` |
| 105 | `tests/server/packAFixes.test.ts` |
| 135 | `tests/server/postgresSchema.test.ts` |
| 77 | `tests/server/regression.test.ts` |

Wszystkie **23/23** pliki mieszczą się w limicie `<= 300` linii (maksimum: **242** linie).

## 3. Wyniki weryfikacji statycznej i testów

- **`npm run typecheck:server`**: exit `0` (0 błędów).
- **`npm run build`**: exit `0`, `✓ 1859 modules transformed.`, `dist/assets/index-BxIknrKE.js 977.82 kB`, `built in 4.71s`.
- **`npm run test:fast`**: w 1. przebiegu `174/175` plików (`875/876` testów) PASS; jedynym błędem było stare oczekiwanie `schemaVersion === 23` w `tests/server/regression.test.ts:36`. Po aktualizacji na `25`: **`npx vitest run tests/server/regression.test.ts`** → **`1 passed (1)`, `2 passed (2)`** (`4.68s`).
- **`GET /api/health` (live)**: `HTTP 200`, `schemaVersion: 25`, `journalMode: "wal"`, `worker.running: true`, `scheduler.running: true`.

## 4. Jak odpalić swoją pierwszą prawdziwą nocną misję w NEXUS

1. Kliknij przycisk **`PERSISTENT`** w nagłówku czatu i wybierz kartę **`Autonomiczny (bez nadzoru)`**.
2. Wpisz konkretny cel misji, ustaw **`Ciągle (następny krok od razu po poprzednim)`** (lub interwał np. co 15 min) oraz czas trwania (np. **`8h (nocna)`** lub godzinę końca `08:00`) i limity bezpieczeństwa (`max iteracji` / `budżet tokenów`).
3. Kliknij **`Uruchom misję`** — agent sam rozbije cel na kroki, zapamięta błędy i wykona do 3 prób samo-naprawy na krok, a w razie ryzykownej akcji zewnętrznej (płatności, maile, usuwanie bazy) bezpiecznie zatrzyma się na **`Oczekuje na zgodę`**.
4. Rano otwórz zakładkę **`Zaplanowane`** i kliknij **`Pokaż raport`**, aby w 3 minuty przeczytać 3-warstwowe podsumowanie (`passed`, `self-corrected`, `blocked`, zużyte iteracje i tokeny).
