# NEXUS — `presentation_create` JSON Serialization & Recovery Fix Report

Date: 2026-12-24  
Repository: `D:\FullStackRoad\NexusBot`

## 1. Potwierdzona przyczyna błędu

1. **Błąd w `repairKnownEscapes()` (`server/computer-use/toolArgsParser.ts`)**:
   - Poprzednia implementacja śledziła `inString` za pomocą prostego `if (ch === '"' && (i === 0 || source[i - 1] !== '\\'))`, bez śledzenia stanu `escaped`. Gdy string kończył się poprawnie zescapowanym backslashem `\\"` (np. ścieżka Windows `"C:\\Users\\Asus\\Desktop\\"`), `inString` odwracało się błędnie na całą resztę 6600+ znakowego JSON-u.
   - Funkcja nie przesuwała indeksu `i` po poprawnych sekwencjach dwuznakowych (`\\`, `\"`, `\/`, `\b`, `\f`, `\n`, `\r`, `\t`, `\uXXXX`), przez co poprawny backslash był traktowany jako nieprawidłowy znak escapowania i zamieniany na błędną sekwencję — skutkując błędem `(after cleanup: Bad escaped character in JSON at position 21 (line 1 column 22))`.
2. **Brak detekcji podwójnie zserializowanego JSON-u (`double_serialized`) oraz strukturalnej diagnostyki**:
   - `safeParseToolArgs()` nie raportował `errorStage`, `errorPosition` ani zamaskowanego `safeContext`.
3. **Błąd odczytu wieloliniowych/polskich tekstów PPTX w `verifyDocxFile` / `verifyPptxFile` (`server/runtime/taskVerifier.ts`)**:
   - Podczas rzeczywistego testu 30-slajdowej polskiej prezentacji wykryto dwa realne błędy w weryfikatorze OOXML: brak `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8` (zamiana polskich znaków diakrytycznych i emoji na znaki zastępcze `` w PS 5.1) oraz surowe znaki kontrolne przed `JSON.parse(raw)` (`Bad control character in string literal in JSON`).
4. **Ograniczona obsługa `INVALID_TOOL_ARGUMENTS` w recovery (`server/routes/chatRoute.ts`, `server/runtime/orchestrationEngine.ts`)**:
   - Poprzedni `chatRoute.ts` wykonywał tylko 1 próbę naprawy JSON bez klasyfikacji `INVALID_TOOL_ARGUMENTS` i bez sprawdzania `killSwitch.isStopped()` między próbami.

## 2. Zmienione pliki

- `server/computer-use/toolArgsParser.ts` — przepisano `repairKnownEscapes()` na deterministyczną maszynę stanów (`inString` + poprawne przeskakiwanie dwuznakowych sekwencji i `\uXXXX`); dodano `errorStage`, `errorPosition`, maskowany `safeContext` oraz jawne wykrywanie `double_serialized`.
- `server/runtime/orchestrationEngine.ts` — dodano `'INVALID_TOOL_ARGUMENTS'` do `DelegationOutcome` i `classifyFailureOutcome()`.
- `server/routes/chatRoute.ts` — rozszerzono recovery parsowania argumentów do maksymalnie `2` kontrolowanych prób (`MAX_TOOL_ARG_RETRIES = 2`), dodano sprawdzanie `killSwitch.isStopped()` przed każdą próbą oraz jawne logowanie `outcome: 'INVALID_TOOL_ARGUMENTS'`.
- `server/runtime/taskVerifier.ts` — dodano `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8` w `verifyDocxFile` i `verifyPptxFile` oraz czyszczenie znaków kontrolnych (`\u0000-\u001f`) przed `JSON.parse`.
- `server/__tests__/presentationJsonSerialization.test.ts` — nowy pakiet 8 testów regresyjnych i E2E (w tym pełny pipeline 30 slajdów z polskimi znakami i znakami specjalnymi).

## 3. Opis naprawy

- **Bezpieczne parsowanie JSON**: `safeParseToolArgs()` nadal najpierw wykonuje czysty `JSON.parse()` (zero modyfikacji treści slajdów, polskich znaków, emoji, cudzysłowów ani formatowania). Dopiero po błędzie uruchamia ostrożny cleanup z nową maszyną stanów `repairKnownEscapes()`, która:
  - nie gubi synchronizacji na `\\"`,
  - nie modyfikuje poprawnych par `\\`, `\"`, `\/`, `\b`, `\f`, `\n`, `\r`, `\t` ani `\uXXXX`,
  - naprawia wyłącznie rozpoznawalne `\:` i pojedyncze nieprawidłowe backslashe Windows.
- **Odrzucenie podwójnej serializacji**: jeśli `JSON.parse()` zwróci `string`, zwraca `errorStage: 'double_serialized'` zamiast cicho podwójnie deserializować lub przepuszczać błędny typ.
- **Diagnostyka bez sekretów**: `safeContext` zawiera okno ~50 znaków wokół `errorPosition` z maskowaniem tokenów (`sk-...`, `AIza...`, `Bearer ...`).
- **Autonomiczne recovery**: `chatRoute.ts` podejmuje maks. 2 kontrolowane próby naprawy `INVALID_TOOL_ARGUMENTS` i zawsze ustępuje przed Emergency Stop (`killSwitch`).

## 4. Wyniki testów

| Zestaw | Wynik |
| --- | --- |
| `presentationJsonSerialization.test.ts` | **8 / 8 PASS** (w tym realny 30-slajdowy polski deck z `zażółć gęślą jaźń`, `"`, `\`, ścieżkami Windows, wieloliniowym tekstem, `🚀`, `€`!) |
| `computerUseToolCalls.test.ts` | **8 / 8 PASS** |
| `computerUseSchemaValidation.test.ts` | **12 / 12 PASS** |
| `orchestratorAutonomousRecovery.test.ts` | **8 / 8 PASS** |
| `computerUse.test.ts` | **9 / 9 PASS** |
| `presentationEngine.test.ts` | **14 / 14 PASS** |
| `npm run typecheck:server` | **PASS** (exit 0) |
| `npm run build` | **PASS** (exit 0) |

## 5. Wynik rzeczywistego E2E

- Wykonano rzeczywiste `presentation_create` dla **30-slajdowej prezentacji** w dwóch przebiegach:
  1. `C:\Users\Asus\Desktop\prezentacja_ChatGPT_dots.pptx` (**126 643 bajty**, 30 slajdów, `transitionsCount: 30`, `animationsCount: 30`, `issues: []`, `warnings: []`, `valid: true`).
  2. Test E2E w `presentationJsonSerialization.test.ts` (`deck_30_pl.pptx` w katalogu tymczasowym na Pulpicie): pełny pipeline `JSON.stringify` → `safeParseToolArgs` → `normalizePresentationArgs` → `validateToolArgs` → `computerUseService.executeTool('presentation_create')` → `verifyPptxFile()` — **`valid: true`, `slideCount: 30`, zweryfikowane polskie znaki `zażółć gęślą jaźń` i `moduł 2` w wyodrębnionym OOXML**.

## 6. Nierozwiązane problemy / ograniczenia

- Nie wykonano eksportu PNG slajdów przez COM PowerPoint w tym przebiegu (weryfikacja objęła `presentation_inspect` oraz odczyt OOXML UTF-8 w `verifyPptxFile`).
- `readAttributes()` w `computerUseToolCalls.ts` nie zostało przebudowywane — pozostaje zgodne z istniejącym kontraktem testowym; w przypadku bardzo złożonych atrybutów HTML z nieescapowanym apostrofem bezpieczniejszy jest format treściowy `<computer_tool name="...">...</computer_tool>`.
