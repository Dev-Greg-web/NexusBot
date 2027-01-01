# Raport naprawy i testu E2E: `Gemini Pro Web`

## 1. Zweryfikowane selektory z prawdziwego DOM `gemini.google.com/app`
Inspekcja na żywo (Chrome CDP `127.0.0.1:9229`, karta `https://gemini.google.com/app`):
- **Edytor promptu:** `div.ql-editor[role="textbox"][aria-label="Enter a prompt for Gemini"][contenteditable="true"]` (wewnątrz `rich-textarea.text-input-field_textarea`)
- **Przycisk wysyłania `↑`:** `button[aria-label="Send message"]` (wewnątrz `<gem-icon-button class="send-button has-input ... submit">`, brak klasy `.send-button` na samym `<button>`)
- **Przycisk dodawania załączników (`+`):** `button[aria-label="Upload & tools"]`
- **Pozycja menu `Files`:** `<gem-menu-item role="menuitem" aria-label="Files. Documents, data, code files">Files</gem-menu-item>`
- **Inputy plików:** 4 ukryte elementy `input[type="file"].hidden-file-input` (`DOM.querySelectorAll('input[type="file"]')`)
- **Chip załączonego pliku MP3:** `<uploader-file-preview class="file-preview-chip">` / `<gem-attachment>` z **rozdzielonymi** spanami:
  - `.gem-attachment-extension-label`: `"MP3"`
  - `.gem-attachment-text`: `"test_beat"` *(bez rozszerzenia `.mp3`!)*
- **Tryb `Chat` / `Task`:** układ `unified` (brak osobnego przycisku `Task` — brak blokady)

## 2. Wykryte i naprawione przyczyny (root causes)
1. **Krytyczny błąd `this`-binding w `attachFileToGeminiComposer()` (`geminiCdpAttach.ts`):**
   - `const send = chrome.cdp.send;` odrywało `this` od instancji `ChromeCdpClient`, przez co **każde** wywołanie na żywo kończyło się błędem `Cannot read properties of undefined (reading 'maxReconnectAttempts')` (testy jednostkowe używały `vi.fn()`, więc go nie wyłapywały).
   - **Naprawa:** `const send = chrome.cdp.send?.bind(chrome.cdp);` + selektory z prawdziwego DOM (`button[aria-label="Upload & tools"]`, `gem-menu-item[aria-label*="Files" i]`, `DOM.querySelectorAll('input[type="file"]')`, weryfikacja chipu po nazwie **bez rozszerzenia** wewnątrz `gem-attachment, uploader-file-preview, .file-preview-chip`, timeout `12s`).
2. **Niezawodne wysyłanie promptu z weryfikacją (`geminiCdpActions.ts`):**
   - Dodano `button[aria-label="Send message"]` na czele `SEND_SELECTORS`.
   - Dodano czyszczenie edytora przed wklejeniem, weryfikację długości tekstu (`>= 80%`) oraz weryfikację wysłania po kliknięciu `↑` (puste pole **lub** przycisk `Stop` **lub** przyrost `user-query`), do 3 prób.
   - Dodano tryb **fail-closed** (`skipSubmit: true`): jeśli `musicPath` istnieje, a chip załącznika nie pojawi się w DOM Gemini, **przycisk `↑` nie jest klikany**.
3. **Odczyt i zapis `Promptbook.md` (`geminiCdpReader.ts`, `geminiStudioWorkflow.ts`):**
   - Podniesiono domyślny timeout do `120s`, stabilność do `2.5s` i wymaganie długości odpowiedzi (`minLength: 100`, nadpisywalne w testach).

## 3. Dowody z testu E2E na żywo (`127.0.0.1:9229` + `http://localhost:5173`)
- **Wysyłanie promptu (Etap 1):** `SEND_RES: {"ok":true,"submitted":true,"awaitingUser":false}`
- **Odczyt odpowiedzi z DOM:** `READ_RES: { ok: true, len: 704, url: 'https://gemini.google.com/app/2eb7e228ee2d7296' }`
- **Zapis `Promptbook.md` i Media Vault:** `PROMPTBOOK_MD: { ok: true, mdExists: true, sizeBytes: 1002, mediaAssetId: 'med-0bda6f4c-c1b', previewUrl: '/api/media/med-0bda6f4c-c1b/preview' }`
- **Auto-załączanie `.mp3` na żywo (Etap 3):**
  - `LIVE_ATTACH_RES: {"ok":true,"attached":true}`
  - `LIVE_CHIPS: ["MP3 test_beat","MP3 test_beat"]`
- **UI `http://localhost:5173` (subagent `browser`):**
  - `NEXUS Online`, panel `Gemini Pro Web (0 zł API)` bez błędów konsoli, lista `ZAPISANE I NIEDOKOŃCZONE PROCESY (1)` widoczna z przyciskami `Wznów`, `Usuń`, `Odśwież`.
- **Uwaga:** automatyczne usuwanie czatu przez menu (`deleteActiveGeminiChat`) zwróciło `menu_button_not_found` (łagodny fallback działa poprawnie bez wywalania sukcesu; testowy chip `.mp3` został usunięty z kompozytora).

## 4. Limity linii i testy automatyczne
- `geminiCdpActions.ts`: **292** linii
- `geminiCdpAttach.ts`: **211** linii
- `geminiCdpReader.ts`: **86** linii
- `geminiStudioWorkflow.ts`: **300** linii
- `geminiStudioStore.ts`: **182** linii
- `npx vitest run tests/server/geminiStudioWorkflow.test.ts`: **11/11 PASS**
- `npm run test:fast`: **190/190 plików, 935/935 testów PASS**
- `npm run typecheck:server`: **PASS**
- `npm run build`: **PASS**
- `npm run build:server`: **PASS**
