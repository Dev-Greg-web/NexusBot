# NEXUS — Presentation Engine Repair & Full Layout Validation Report

**Date:** 2026-12-24  
**Final Status:** `FIXED AND VERIFIED`

---

## 1. Wykryte przyczyny źródłowe

1. **P1 — `chart` (`presentationNormalizer.ts`, `presentationSlideFallback.ts`, `presentationPlanner.ts`)**:
   - W `unwrapNestedLayoutSlide` warunek `currentLayout in LAYOUT_ALLOWED_FIELDS && isPlainObject(slide[currentLayout])` dopasowywał poprawny, kanoniczny obiekt `slide.chart` (ponieważ `chart` jest jedynym layoutem, którego nazwa jest jednocześnie dozwolonym polem obiektowym w `LAYOUT_ALLOWED_FIELDS.chart`).
   - Normalizator usuwał `slide.chart` i rozpłaszczał jego pola (`type`, `labels`, `values`, `unit`) na poziom główny slajdu, co powodowało późniejszy downgrade `chart` do `cards` lub `conclusion`.
   - Dodatkowo w `presentationSlideFallback.ts` niekompletny `chart` był degradowany przez `downgradeSlide`, a w `presentationPlanner.ts` odczyt `slide.chart!.labels.length` groził wyjątkiem `TypeError` przy obiekcie `chart` bez tablicy `labels`.

2. **P2 — `split` (`presentationSlideFallback.ts`)**:
   - Fallback wstrzykiwał fikcyjne tytuły `Zakres A` i `Zakres B`, arbitralnie dzielił listę `items` na połowę (`Math.ceil(items.length / 2)`) oraz wywoływał `downgradeSlide` przy brakujących danych.

3. **Dodatkowe problemy wykryte podczas audytu pozostałych layoutów**:
   - `presentationSlideFallback.ts`:
     - `getFallbackTitle` generował sztuczny tytuł `Podsumowanie` oraz podkradał `leftTitle`/`rightTitle`/`insightTitle`/`kicker`.
     - `normalizeCardObjects` / `itemsToCards` wstrzykiwały placeholdery `Punkt N`, `Element N`, `Kluczowy punkt N` oraz kopiowały `title` jako `body`.
     - `infographic` rozbijał pojedynczą kartę lub dopisywał `{ title: 'Wniosek' }`.
     - `image_text` kopiował `title` jako `rightTitle` i ciągnął punkty z niezwiązanych pól (`items`).
     - `quote` pobierał `items[0]` jako cytat.
     - `conclusion` dopisywał `bullets = [fallbackTitle]`.
     - `timeline`, `process_diagram`, `statistics` po cichu odrzucały niepoprawne wpisy.
     - Wszystkie niekompletne layouty (oraz nieznane layouty) były degradowane przez `downgradeSlide` do `cards`/`conclusion`.
   - `presentationPlanner.ts`: sprawdzenie `quote` używało `requireText(slide.quoteText || slide.title, 'quoteText')`, maskując brak `quoteText` tytułem slajdu.
   - `scripts/presentation_engine.py`: wykryto podczas E2E 12 layoutów, że `cmd_inspect` wymagał pola `centerLabel` (`infographic`) w wyekstrahowanym tekście OOXML, mimo że `build_infographic_slide` renderuje `centerLabel` wewnątrz obrazu PNG (`render_infographic_hub_png`). W rezultacie każdy poprawny slajd `infographic` z `centerLabel` fałszywie nie przechodził Content QA (`MISSING_CONTENT`).

---

## 2. Zmienione i dodane pliki

| Plik | Linie | Zmiana |
| --- | ---: | --- |
| `server/computer-use/presentation/presentationNormalizer.ts` | 243 | Dodano `isNestedSlideWrapper` — `slide.chart` nie jest już odpakowywany jako wrapper, chyba że faktycznie opakowuje wewnętrzny obiekt `chart` lub pola poziomu slajdu. |
| `server/computer-use/presentation/presentationSlideFallback.ts` | 297 | Usunięto `downgradeSlide` i `itemsToCards`. Usunięto `Zakres A`/`Zakres B`, `Podsumowanie`, `Punkt N`, `Element N`, `Kluczowy punkt N`, `Wniosek` oraz arbitralne dzielenie list. Dla `split` dodano wyłącznie jednoznaczną naprawę z jawnych 2 kolumn (`columns`). Zachowano nietkniętą logikę naprawy `comparison` oraz limitowania `hero`. |
| `server/computer-use/presentation/presentationPlanner.ts` | 282 | Rozszerzono `PLACEHOLDER_RE`, zabezpieczono walidację `chart` przed brakiem `labels` i wartościami nieliczbowymi (`NaN`/`Infinity`), poprawiono walidację `quoteText` (bez fallbacku na `title`). |
| `scripts/presentation_engine.py` | 1699 | W `cmd_inspect` wykluczono `centerLabel` dla layoutu `infographic` z porównania tekstowego (analogicznie do `chart`), ponieważ etykieta jest renderowana w PNG. |
| `server/__tests__/presentationNormalizationAndLayouts.test.ts` | 293 | Dodano 18 testów regresji dla `chart`, `split`, zagnieżdżonych wrapperów, wszystkich pozostałych layoutów oraz odrzucenia błędów przed zapisem PPTX. |

Wszystkie zmodyfikowane/nowe pliki `.ts` spełniają regułę `≤ 300` linii.

---

## 3. Wyniki testów

- **Testy Presentation & Schema (`vitest`)**:
  - `presentationNormalizationAndLayouts.test.ts`: **18/18 PASS**
  - `presentationEngine.test.ts`: **14/14 PASS** (w tym brak ostrzeżenia `unwrapped nested "chart"` i `downgraded slide 3 from "chart" to "cards"`)
  - `presentationWorkflow.test.ts`: **5/5 PASS**
  - `computerUseSchemaValidation.test.ts`: **12/12 PASS**
- **Pełne `npm test`**: **38 plików, 231/231 testów PASS** (`25.92s`)
- **`npm run typecheck:server`**: **PASS** (exit code 0)
- **`npm run build`**: **PASS** (exit code 0, `vite build` 2.72s)

---

## 4. Artefakty walidacji końcowej (ETAP 5)

Wszystkie artefakty zachowano w osobnym katalogu (poprzednie artefakty w `tmp/computerius-acceptance-*` nie były ruszane):

- `d:/FullStackRoad/NexusBot/tmp/presentation-repair-validation-2026-12-24/full-layouts-deck.pptx`
- `d:/FullStackRoad/NexusBot/tmp/presentation-repair-validation-2026-12-24/previews/slide_01.png` … `slide_12.png`
- `d:/FullStackRoad/NexusBot/tmp/presentation-repair-validation-2026-12-24/validation-results.json`
- `d:/FullStackRoad/NexusBot/tmp/presentation-repair-validation-2026-12-24/python-pptx-inspection.json`
- `d:/FullStackRoad/NexusBot/tmp/presentation-repair-validation-2026-12-24/run_validation.ts`
- `d:/FullStackRoad/NexusBot/tmp/presentation-repair-validation-2026-12-24/inspect_pptx.py`

**Testy negatywne przed zapisem PPTX**: **13/13 odrzuconych (`ok: false`, `fileWritten: false`)** — `chart-missing-labels`, `chart-length-mismatch`, `split-missing-right`, `split-only-bullets`, `comparison-single-col`, `timeline-missing-steps`, `process-missing-steps`, `statistics-empty`, `cards-empty`, `infographic-single-card`, `image-text-empty`, `quote-empty`, `conclusion-empty`.

---

## 5. Niezależna inspekcja PPTX (`python-pptx`)

- `slideCount`: **12**
- `emptySlides`: **[]**
- `slidesWithPlaceholders`: **[]**
- `hasZakresAB`: `false` na wszystkich slajdach
- `author`: `""` (zachowana ochrona PII)
- Slajdy z osadzonymi obrazami (`pictureCount`):
  - Slajd 3 (`image_text`): **1** (grafika tematyczna)
  - Slajd 8 (`cards`): **3** (ikony kart)
  - Slajd 9 (`infographic`): **1** (diagram hub)
  - Slajd 10 (`chart`): **1** (wykres matplotlib)
- `presentation_inspect`: **ok: true, verified: true, 0 błędów** (1 niegroźne ostrzeżenie `TEXT_OVERFLOW_RISK` na tytule slajdu 12 — wizualnie mieści się w jednej linii).

---

## 6. Wynik renderowania i kontroli wizualnej PNG

Wyrenderowano wszystkie **12/12 slajdów** (1280×720 PNG) przez `presentation_render_previews` (izolowana instancja PowerPoint COM). Wszystkie 12 plików PNG zostało obejrzanych wizualnie:

- Brak pustych slajdów.
- Wykres na slajdzie 10 (`chart`) wyrenderowany poprawnie z etykietami (`Chart`, `Split`, `Comparison`, `Pozostałe`), wartościami (`5`, `4`, `3`, `9`) i panelem wniosków.
- Diagram hub na slajdzie 9 (`infographic`) zawiera `NEXUS QA` w centrum, 4 węzły i 4 karty legendy.
- Brak placeholderów (`Zakres A/B`, `Opcja 1/2`, `Punkt N`, `Podsumowanie`).
- Brak uciętego lub nakładającego się tekstu (łącznie z tytułem na slajdzie 12).
- Brak nieuzasadnionych downgrade — wszystkie 12 slajdów zachowało swój docelowy layout.

---

## 7. Status każdego layoutu

| # | Layout | Normalizacja | Walidacja negatywna | Budowa PPTX | Render PNG & Visual QA | Status |
| ---: | --- | --- | --- | --- | --- | --- |
| 1 | `hero` | PASS | PASS | PASS | PASS (`slide_01.png`) | **PASS** |
| 2 | `split` | PASS | PASS (2/2) | PASS | PASS (`slide_02.png`) | **PASS** |
| 3 | `image_text` | PASS | PASS | PASS | PASS (`slide_03.png`) | **PASS** |
| 4 | `comparison` | PASS | PASS | PASS | PASS (`slide_04.png`) | **PASS** |
| 5 | `timeline` | PASS | PASS | PASS | PASS (`slide_05.png`) | **PASS** |
| 6 | `process_diagram` | PASS | PASS | PASS | PASS (`slide_06.png`) | **PASS** |
| 7 | `statistics` | PASS | PASS | PASS | PASS (`slide_07.png`) | **PASS** |
| 8 | `cards` | PASS | PASS | PASS | PASS (`slide_08.png`) | **PASS** |
| 9 | `infographic` | PASS | PASS | PASS | PASS (`slide_09.png`) | **PASS** |
| 10 | `chart` | PASS | PASS (2/2) | PASS | PASS (`slide_10.png`) | **PASS** |
| 11 | `quote` | PASS | PASS | PASS | PASS (`slide_11.png`) | **PASS** |
| 12 | `conclusion` | PASS | PASS | PASS | PASS (`slide_12.png`) | **PASS** |

---

## 8. Pozostałe ryzyka

- `presentation_render_previews` domyślnie załącza maksymalnie 6 obrazów w odpowiedzi narzędzia (choć eksportuje wszystkie 12 plików PNG na dysk). Przy prezentacjach > 6 slajdów model musi przekazać `slideIndices`, jeśli ma obejrzeć pozostałe slajdy w pętli Visual QA.
- Heurystyka `TEXT_OVERFLOW_RISK` w `cmd_inspect` potrafi zgłosić fałszywy alarm dla jednowierszowych tytułów na `conclusion` (slajd 12: estymacja `1.17"` vs `0.85"`), ponieważ nie uwzględnia faktycznej szerokości czcionki `Segoe UI`.
- Wykresy (`chart`) i `centerLabel` (`infographic`) są osadzane jako obrazy PNG, więc `python-pptx` nie może bezpośrednio wyekstrahować tekstu wewnątrz tych grafik (weryfikacja odbywa się wizualnie).
- Tryb `applyEffects: true` (animacje/przejścia COM) nie był włączany w syntetycznym decku 12 layoutów, aby uniknąć dodatkowej zmiennej w teście struktury; pozostaje pokryty przez istniejące testy i PowerPoint COM.
