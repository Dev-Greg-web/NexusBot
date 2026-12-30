# NEXUS — Native Presentation Engine Hardening Report

## 1. Wynik audytu i przyczyny źródłowe

1. **Nieobsługiwane layouty i utrata treści**: `presentationNormalizer.ts` nie posiadał bezpiecznego fallbacku dla nieznanych nazw layoutów (`!(layout in LAYOUT_ALLOWED_FIELDS)`), a usuwanie nieobsługiwanych pól (`content`, `takeaway`) na znanych layoutach mogło wyrzucić prawidłową treść.
2. **Brak dwutrybowego systemu źródeł i normalizacji przypisów**: brakowało `sourcesMode` (`with_sources` / `without_sources`), schematu `sources`, automatycznej renumeracji przypadkowych oznaczeń `S1, S2, S4` do sekwencji `[1], [2], [3]`, dedykowanego estetycznego slajdu `sources` z klikalnymi linkami oraz usuwania pustego slajdu źródeł w trybie `without_sources`.
3. **Luki w Visual QA (`scripts/presentation_engine.py`, `presentationPreviewService.ts`)**: `cmd_inspect` nie sprawdzał kontrastu niewidocznego tekstu (`INVISIBLE_TEXT`), integralności osadzonych obrazów (`INVALID_IMAGE`), obecności wykresu na slajdzie `chart` (`BROKEN_CHART`), nieczytelnych fontów `< 8pt` (`ILLEGIBLE_FONT`) ani ciężkiego przepełnienia tekstu (`TEXT_OVERFLOW`); `presentationPreviewService.ts` nie weryfikował nagłówka PNG / wymiarów IHDR.

## 2. Zmienione / dodane pliki

| Plik | Linie | Zakres zmian |
| --- | ---: | --- |
| `server/computer-use/presentation/presentationTypes.ts` | 290 | Dodano layout `'sources'` do `SlideLayoutType` / `ALL_SLIDE_LAYOUTS`, typy `PresentationSourcesMode` i `PresentationSourceEntry`, pola `sourcesMode` / `sources`. |
| `server/computer-use/presentation/presentationTools.ts` | 106 | Rozszerzono schemat `presentation_create` o `sourcesMode` (`with_sources` \| `without_sources`) i `sources` (na poziomie spec i slajdu) oraz zaktualizowano opis narzędzia. |
| `server/computer-use/presentation/presentationSources.ts` | 221 | Nowy moduł: `detectSourcesModeFromPrompt`, walidacja URL `http(s)://`, renumeracja `[S1]`, `(S2)`, `[S1, S2, S4]` → `[1]`, `[2]`, `[3]`, generowanie końcowego slajdu `sources` (tryb A) oraz czyszczenie znaczników i pustych slajdów źródeł (tryb B). |
| `server/computer-use/presentation/presentationRequirements.ts` | 247 | Dodano `sourcesMode` do `PresentationRequirementsContract` i wykrywanie preferencji z promptu użytkownika. |
| `server/computer-use/presentation/presentationDirective.ts` | 56 | Dodano jawną dyrektywę `SOURCES MODE` (`with_sources` / `without_sources`) dla modelu. |
| `server/computer-use/presentation/presentationNormalizer.ts` | 295 | Dodano `sources` do `LAYOUT_ALLOWED_FIELDS`, bezpieczne aliasy i fallback nieobsługiwanych layoutów do `cards` z zachowaniem treści, zachowanie `content`/`takeaway` w `subtitle` przed czyszczeniem nieznanych pól; `comparison` nigdy nie jest zamieniane na `conclusion`. |
| `server/computer-use/presentation/presentationPlanner.ts` | 288 | Integracja `normalizePresentationSources` i walidacja slajdu `sources` (wymaga ≥ 1 poprawnego URL lub bulletów). |
| `server/computer-use/presentation/presentationPreviewService.ts` | 194 | Weryfikacja sygnatury PNG (`89 50 4E 47 ...`) i niezerowych wymiarów IHDR przed uznaniem podglądu za poprawny. |
| `scripts/presentation_engine.py` | — | Dodano `build_sources_slide` (1- lub 2-kolumnowa siatka `[1]`, `[2]`, ..., klikalne hiperłącza `run.hyperlink.address`, typografia ≥ 9.8–11.5pt) oraz kontrole Visual QA: `INVISIBLE_TEXT`, `INVALID_IMAGE`, `BROKEN_CHART`, `ILLEGIBLE_FONT`, `TEXT_OVERFLOW`. |
| `server/__tests__/presentationEngineHardening.test.ts` | — | 6 nowych testów regresyjnych (wykrywanie trybu źródeł, `with_sources`, `without_sources`, fallback bez utraty treści, realna prezentacja 10 slajdów + `sources` + `image_text` + `chart`, realna prezentacja 30 slajdów bez źródeł). |
| `ARCHITECTURE.md` | — | Zaktualizowano wpisy `presentationRequirements.ts`, `presentationSources.ts`, `presentationNormalizer.ts`, `presentationPlanner.ts`. |

Wszystkie zmodyfikowane pliki TypeScript mieszczą się w limicie ≤ 300 linii (max: `295` linii).

## 3. Wyniki testów i weryfikacji

Polecenie:
`npx vitest run server/__tests__/presentationEngineHardening.test.ts server/__tests__/presentationEngine.test.ts server/__tests__/presentationNormalizationAndLayouts.test.ts server/__tests__/presentationRequirementsEnforcement.test.ts server/__tests__/presentationJsonSerialization.test.ts server/__tests__/presentationWorkflow.test.ts server/__tests__/presentationFinalAcceptance.test.ts --testTimeout=60000`
oraz `npm run typecheck:server` i `npm run build`:

- **Pakiet testów prezentacji (Vitest)**: **7/7 plików, 77/77 testów PASS** (exit `0`).
  - `presentationEngineHardening.test.ts`: 6/6 PASS (10 slajdów + `image_text` + `chart` + `sources` oraz 30 slajdów `without_sources` przeszły `presentation_create` i `presentation_inspect` bez błędów).
  - `presentationNormalizationAndLayouts.test.ts`: 18/18 PASS.
  - `presentationRequirementsEnforcement.test.ts`: 16/16 PASS.
  - `presentationEngine.test.ts`: 14/14 PASS.
  - `presentationFinalAcceptance.test.ts`: 10/10 PASS.
  - `presentationJsonSerialization.test.ts`: 8/8 PASS.
  - `presentationWorkflow.test.ts`: 5/5 PASS.
- **`npm run typecheck:server`**: **PASS** (exit `0`).
- **`npm run build`**: **PASS** (exit `0`, zbudowano w `2.56s`).

## 4. Problemy wizualne i weryfikacja Visual QA

- Strukturalne i wizualne kontrole w `cmd_inspect` obejmują teraz: `OUT_OF_BOUNDS`, `EMPTY_SLIDE`, `TEXT_OVERLAP`, `PLACEHOLDER_TEXT`, `INVISIBLE_TEXT` (kontrast < 2.2:1 na wypełnionym kształcie), `INVALID_IMAGE` (`PIL.Image.verify()` + wymiary > 0), `BROKEN_CHART` (slajd `chart` bez wykresu/obrazu), `ILLEGIBLE_FONT` (< 8pt) oraz `TEXT_OVERFLOW` (> 1.85× wysokości pola).
- `presentationPreviewService.ts` sprawdza realną sygnaturę PNG i niezerowe wymiary IHDR każdego wyeksportowanego podglądu.
- Istnienie samego pliku `.pptx` nadal nie ustawia `Visual QA: PASSED` — bez poprawnych podglądów PNG status pozostaje `SKIPPED` / `NOT_RUN` / `PARTIALLY_VERIFIED`.

## 5. Ograniczenia

- `INVISIBLE_TEXT` w `cmd_inspect` sprawdza tekst na kształtach z jawnym wypełnieniem (`shape_bg`), aby uniknąć fałszywych alarmów dla nakładek na wielowarstwowych kartach/gradientach.
- Pełna pętla renderowania podglądów PNG przez COM (`presentation_render_previews`) wymaga środowiska Windows z zainstalowanym Microsoft PowerPoint; bez niego status Visual QA jest uczciwie oznaczany jako `SKIPPED`.
- **Pełny przebieg wszystkich 50 plików Vitest w jednym uruchomieniu** nie był powtarzany po ostatniej zmianie (wcześniej uruchomiono wszystkie 7 plików prezentacyjnych).

## 6. Status LIVE E2E

- **LIVE E2E: NIE WYKONANO (nie deklarowane jako PASS).** Testy wykonały realne generowanie i inspekcję plików `.pptx` przez `scripts/presentation_engine.py`, ale nie uruchamiały pełnego przepływu LIVE E2E z modelem LLM przez czat.
