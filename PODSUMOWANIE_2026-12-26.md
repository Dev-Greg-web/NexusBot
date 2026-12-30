# NEXUS LIVE — Podsumowanie prac i architektury (26.12.2026)

> Kompleksowe podsumowanie wszystkiego, co zostało zdiagnozowane, wdrożone, przetestowane, pobrane oraz zaplanowane podczas sesji w dniu **26 grudnia 2026 r.**

---

## 1. Środowisko i sprzęt

- **Projekt:** `D:\FullStackRoad\NexusBot`
- **Uruchamianie jednym poleceniem:** `npm run dev:all` (`node scripts/dev-all.mjs`)
  - Backend: `tsx watch apps/backend/index.ts` → `http://127.0.0.1:8787`
  - Web UI: Vite → `http://localhost:5173`
  - Dock / Widget Live: Electron → `apps/desktop/main.cjs`
- **Sprzęt docelowy:**
  - GPU: **NVIDIA GeForce RTX 2060 (6 GB VRAM)**
  - RAM: **16 GB DDR4**
  - CPU: **Intel Core i7 (16 wątków)**
  - System: Windows (PowerShell 5.1)
- **Klucze / konfiguracja (lokalnie, poza Gitem):**
  - Plik `.env`: `GROQ_API_KEY=gsk_***` *(UWAGA: zrotuj stary klucz na `console.groq.com/keys`, ponieważ pojawił się w czacie)*
  - Zmienne systemowe Windows (`setx`):
    - `NEXUS_WHISPER_MODEL=D:\FullStackRoad\NexusBot\models\ggml-large-v3-turbo-q5_0.bin`
    - `WHISPER_CPP_MODEL=D:\FullStackRoad\NexusBot\models\ggml-large-v3-turbo-q5_0.bin`
  - Profil Chrome: `D:\FullStackRoad\NexusBot\data\chrome-profile` (dedykowany port CDP `9223`)
  - Odcisk głosu właściciela: `D:\FullStackRoad\NexusBot\data\owner-voiceprint.json`

---

## 2. Porównanie wydajności (PRZED → PO)

| Etap | Przed | Po | Zmiana |
| :--- | :--- | :--- | :--- |
| **STT (rozpoznawanie mowy)** | `3.2 – 11.7 s` (`ggml-small.bin`, CPU) | **`0.45 – 0.66 s`** (`large-v3-turbo-q5_0`, RTX 2060 CUDA) | **~8–20× szybciej** |
| **LLM (odpowiedź / decyzje)** | `5 – 14 s` + częste `429`/`400` (`openrouter/free`) | **`0.15 – 0.55 s`** (`groq/openai/gpt-oss-120b`) | **~20–30× szybciej** |
| **TTS (synteza głosu PL)** | `1.7 – 3.25 s` (Edge TTS / wolny SAPI) | **`0.54 – 0.80 s`** (Piper; samo `infer`: **`71 ms`**, RTF `0.075`) | **~3–5× szybciej** |
| **Proste akcje na PC (`mkdir`, karty, pauza)** | `15 – 30 s` (wizyjne klikanie) | **`5 – 370 ms`** (natywne akcje + CDP) | **~50–100× szybciej** |
| **Cały cykl zwykłej rozmowy** | `15 – 31 s` | **`~1.5 s`** | **~10–20× szybciej** |

---

## 3. Wszystko, co zostało wdrożone i naprawione

### A. Routing OpenRouter i polityka darmowych modeli
- `shared/providers/openrouter.ts` — rozszerzono sprawdzanie cen (`request`, `image`, `audio`), parsowanie `architecture.modality` oraz dodano `isTextChatModel()` / zaostrzono `isVerifiedFreeModel()`, aby wykluczyć nietekstowe modele (np. **`google/lyria-4`** zwracający HTTP 400).
- `modules/nexus-live/liveBrainRouter.ts` — postawiono `openrouter/free` na początku `free_pool`, odfiltrowano modele nietekstowe (`toolcall`, `lyria`, `embed`, `rerank`, `moderation`, `whisper`, `tts`, `imagen`, `flux`) oraz dodano logowanie `[nexus-live] provider_stream_failed`.
- `shared/security/keyRotation.ts` & `modules/router/router.ts`:
  - `skipKeyCooldownOn429` dla darmowych modeli OpenRouter (`:free` i `openrouter/free`), aby `429` na jednym modelu nie blokował całego klucza API,
  - fallback i per-modelowy cooldown przy HTTP `400` z OpenRouter (`isOpenRouterModelBadRequest`),
  - opcjonalny `ttftTimeoutMs` w `RouteRequest` (`8000 ms` dla Live zamiast 25–40 s),
  - przywrócono `maxTokens: 1024` (przy `256` modele reasoning zwracały pusty tekst).

### B. Audio, VAD, eliminacja echa i podwójnych dymków
- `apps/desktop/live.js`:
  - Naprawiono **podwójne wywołanie `startMic()`** (wyścig między startem pliku a eventem `skydive.enter`) przez flagi `micStarting` i `micRunId` — zniknęło 2× tempo PCM oraz jąkanie *„Cześć, cześć, cześć, cześć.”*.
  - `ScriptProcessor` zmniejszony z `4096` na `2048` (szybsza reakcja VAD).
  - Przywrócono `autoGainControl: true` (wyłączenie obniżyło głośność mikrofonu 5× i ucinało końcówki zdań).
  - Odtwarzanie TTS przeniesiono do Electrona przez **`AudioContext.decodeAudioData`** (omija ograniczenia `media-src` CSP i długich `data:` URL) + obsługa `tts.audio` / `tts.stop` / `tts.ended`.
  - Przyciski `×` (`collapseToDock`) i `Stop` wysyłają `session.stop` po WebSockecie (natychmiast przerywa TTS i kolejkę).
- `apps/desktop/main.cjs` & `apps/desktop/live.html`:
  - Dodano `app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')`.
  - Rozszerzono CSP o `media-src 'self' data: blob:;`.
- `apps/desktop/skydiveState.js`:
  - Naprawiono **podwójne dymki odpowiedzi asystenta** (finalny `transcript` aktualizuje istniejącą kartę `streamingCardId` zamiast dodawać duplikat).
- `modules/nexus-live/vadSegmenter.ts`:
  - Dodano bufor **`preRollMs`** (`384 ms` — nie ucina pierwszej sylaby).
  - Dodano **histerezę** (`0.45×` progu przy podtrzymaniu mowy — nie przerywa na cichszych słowach).
- `modules/nexus-live/liveVoicePipeline.ts`:
  - Naprawiono błąd 2× zawyżonego `durationMs` w logu `voice_input_received` (bajty vs próbki) i dodano `bytes`, `rmsPeak`, `startedAt`, `endedAt`, `pcmHash`.
  - Dodano bramkę anti-echo (`allowVoiceBargeIn`, `postTtsCooldownMs: 700`), wersjonowanie kolejki (`queueGeneration`) + `cancelPending()` (limit kolejki `pendingSegments >= 1`).
  - Dodano `sanitizeSttTranscript()` (wycina `[MUZYKA]`, `(muzyka)`, `♪...♪`, samą interpunkcję i typowe halucynacje ciszy na cichych segmentach).
- `modules/nexus-live/liveWsBridge.ts`:
  - Ochrona stanu sesji (`state !== 'ACTIVE'`) w `processVoiceUtterance`.
  - `vadConfig: { rmsThreshold: 0.045, hangoverMs: 750, preRollMs: 384 }`.
  - `session.stop` / `barge_in` / `reclaim_control` / `emergency_stop` wywołują `cancelPending()`.

### C. Lokalny Whisper STT na RTX 2060 (CUDA)
- Pobrano binaria CUDA 12.4 (`ggml-org/whisper.cpp` release `b5454`, ~653 MB) → `tools/whisper/` (`whisper-server.exe`, `whisper-cli.exe`, `ggml-cuda.dll`).
- Pobrano model **`ggml-large-v3-turbo-q5_0.bin`** (~547 MB) → `models/ggml-large-v3-turbo-q5_0.bin`.
- Zweryfikowano wykrycie GPU: `NVIDIA GeForce RTX 2060, compute capability 7.5, VRAM: 6143 MiB`.
- Stary `models/whisper/ggml-small.bin` zmieniono na `.bak` (wyłączony).
- `modules/nexus-live/localWhisperStt.ts`:
  - Auto-start `whisper-server.exe` na `http://127.0.0.1:8178` (`windowsHide: true`, zamykany przy `exit`/`SIGINT`/`SIGTERM`) + `warmupWhisperServer()` z logiem `whisper_server_ready`.
  - Fallback na `DEFAULT_MODEL_CANDIDATES`, gdy jawny `modelPath` nie istnieje (ostrzeżenie logowane tylko raz).
  - Fallback na `whisper-cli.exe`, jeśli serwer nie odpowiada.
  - Dodano `temperature: '0.0'` i słownikową podpowiedź `prompt` z polskimi komendami (`Otwórz NotebookLM, wejdź do notatnika Nexus Bot, otwórz YouTube, utwórz folder na pulpicie, otwórz Notatnik, kliknij.`).

### D. TTS: Edge Neural + błyskawiczny lokalny Piper
- `modules/nexus-live/edgeNeuralTts.ts` — darmowy głos neuronowy **`pl-PL-ZofiaNeural`** (`msedge-tts`), walidacja MP3 (`>= 100 B`), log `edge_tts_synthesized`, fallback na SAPI.
- `modules/nexus-live/localPiperTts.ts` — domyślny lokalny TTS (`tools/piper/piper.exe` + `models/piper/pl_PL-gosia-medium.onnx` pobrany z tagu **`v1.0.0`** — naprawa błędu `"aɪ" is not a single codepoint` z gałęzi `main`!).
  - Naprawiono głośny **szum/strzelanie** (nieparzysty plik `165015 B` przez konwersję `\n → \r\n` na `stdout` w Windowsie!) przez zapis do tymczasowego pliku `.wav` (`-f`), przekazanie tekstu jako `Buffer.from(text, 'utf8')` oraz sprawdzenie nagłówka `RIFF` i parzystości rozmiaru.
  - Łańcuch fallbacku: **`LocalPiperTts` → `EdgeNeuralTts` → `LocalWindowsTts`**.
- Usuwanie URL-i i UUID-ów przed syntezą w obu TTS + limit `tts_truncated` (~280 znaków) w `liveWsBridge.ts`.

### E. Błyskawiczny mózg Groq + natywne Function Calling (15+ narzędzi)
- `modules/nexus-live/groqLiveBrain.ts`:
  - Automatyczne wczytywanie `GROQ_API_KEY` z `.env` (`readGroqApiKey()`), logi `groq_skipped`, `groq_attempt`, `groq_failed`, `groq_completed`.
  - Rotacja modeli: `openai/gpt-oss-120b` → `openai/gpt-oss-20b` → `qwen/qwen3.8-27b` (usunięto `llama-3.3-70b-versatile` zwracające 404).
  - `reasoning_effort: 'low'` dla `gpt-oss-*`; `max_tokens >= 1024` + `reasoning_effort: 'none'` dla `qwen/*`.
  - Zachowanie stanu `conversation` / wyników narzędzi przy przeskakiwaniu modeli po `429`.
  - Natywne Function Calling (`tools` + `tool_choice: 'auto'`), pętla do **`MAX_TOOL_ITERATIONS = 5`**, nadrzędny `killSwitch.isStopped()` przed każdym narzędziem.
  - `sanitizeSpokenResult()` — blokuje czytanie surowych linii DOM (`button:`, `a:`, `mat-card:`) na głos; nigdy nie kończy tury pustym `chars: 0`.
  - Wyłączono stary kruchy parser `<live_action>` na ścieżce Groq (został tylko dla kompatybilności testów z customowym `routeTurn`).

### F. Pełne sterowanie komputerem i zalogowanym Chrome (CDP `9223`)
- `modules/nexus-live/liveInstantActions.ts`:
  - `fs_mkdir`, `fs_write_file`, `fs_list_dir` (aliasy `Desktop`/`Pulpit`, `Documents`/`Dokumenty`, `Downloads`/`Pobrane`).
  - `open_url`, `open_app`, `focus_window`, `click_text` (Windows UIAutomation), `type_text` (schowek + `Ctrl+V` dla polskich znaków), `press_keys` (z blokadą samobójczego `ALT+F4` na oknie Electron / Nexus Live!).
  - Ignorowanie halucynacyjnych akcji (np. `chat`, `none`, `reply`).
- `modules/computer-use/chromeSession.ts`:
  - Stały profil **`data/chrome-profile`** (zapisane logowania Google/NotebookLM/YouTube) na dedykowanym porcie CDP **`9223`** (przeniesione z `9222` przez kolizję / 404 z `chrome://inspect`).
  - Fallback `readDevToolsActivePortWsUrl()` do bezpośredniego `ws://` z pliku `DevToolsActivePort`.
  - Ujednolicony profil, `data/chrome-profile/` wykluczone z Gita i Vite (`vite.config.ts`: `optimizeDeps.entries: ['index.html']`, `server.watch.ignored: ['**/data/**', '**/tools/**', '**/models/**']` — koniec błędów `EPERM`!).
- `modules/nexus-live/cdpBrowserActions.ts` (zainstalowano `playwright`):
  - Łączenie przez `chromium.connectOverCDP` z `browser.contexts()[0]` (zachowuje zalogowane cookies).
  - Narzędzia: `browser_open_url` (deduplikacja `notebooklm.google.com ↔ notebook.google.com`, `waitForSpaAndSnapshot`, skrócony snapshot ≤ 1200 znaków), `browser_list_tabs`, `browser_switch_tab`, `browser_read_page` (rozszerzone selektory o `mat-card`, `[role="link"]`, `[role="button"]`, `[role="listitem"]`, `[role="article"]`, `[tabindex="0"]`, deduplikacja i filtrowanie `Google Account:` / `Google apps` / ikon Material), `browser_click_text` (plain JS string — naprawa błędu `tsx`/`esbuild` **`ReferenceError: __name is not defined`**, dopasowanie bez spacji `"Nexus Bot" → "NexusBot"`, `scrollIntoView` + prawdziwe `page.mouse.click(x, y)`, ponowienia do 1.5 s), `browser_type`, `browser_search_youtube`, `browser_go_back`, `browser_close_tab` (chroni ostatnią kartę), `browser_close_window`, `browser_reload`, `browser_scroll`, `browser_media_control` (`pause`/`play`/`toggle_play`/`mute`/`unmute` bezpośrednio na `<video>` nawet w tle!).
  - Czysty UI: `browser_read_page` wyświetla w widgecie `Przeanalizowano stronę` (loguje tylko liczbę elementów), `browser_open_url` obcina sekcję `Widoczne elementy:`.
- `modules/nexus-live/liveOrchestratorHandoff.ts`:
  - Naprawiono `HANDOFF_FAILED: FOREIGN KEY constraint failed` przez sprawdzanie istniejącego `agentId` w tabeli `agents`.
- `apps/backend/index.ts` & `apps/desktop/desktopControlUi.js`:
  - Zatrzymywanie zaległych zadań SQLite (`queued`, `running`, `retry_wait` → `cancelled`, `halted_on_restart`) **przed** uruchomieniem `startTaskWorker()` — `Nexus Core` nie wpada już w zapętloną pracę przy starcie.
  - Etykieta **`USER`** zmieniona na **`PAUSED`**.
  - Domyślna zgoda pulpitu dla Live (`autoGrantDesktopConsent`, przy zachowaniu nadrzędnego `killSwitch` / STOP AI).

### G. Voice Lock (weryfikacja wyłącznie Twojego głosu)
- `modules/nexus-live/voiceLockService.ts` + integracja w `liveVoicePipeline.ts`, `liveTypes.ts`, `liveWsServer.ts` (dodano `voice_lock.enroll_start`, `voice_lock.enroll_cancel`, `voice_lock.clear` — naprawa błędu `INVALID_MESSAGE`), `liveWsBridge.ts`, `apps/desktop/live.html`, `live.js`.
- Silnik docelowy: **`sherpa-onnx-node`** + **`wespeaker_en_voxceleb_resnet34_LM.onnx`** (~27 MB, CPU, 0 VRAM; lepszy od CAM++ pod kątem niezależności od długości próbki).
- Rejestracja 3 próbek mowy → uśredniony znormalizowany wektor L2 w `data/owner-voiceprint.json` (poza Gitem).
- Próg domyślny `cosine similarity = 0.55`; fail-open bez modelu/voiceprintu; weryfikacja **przed** Whisperem (oszczędza GPU/CPU i ignoruje obce głosy).

### H. Smart Barge-In (3-warstwowe przerywanie mowy)
- `modules/nexus-live/liveVoicePipeline.ts`, `liveWsBridge.ts`, `apps/desktop/live.js`:
  - Buforowanie mowy podczas TTS w osobnym `bargeInChunks` — po zatwierdzeniu barge-in słowa **nie giną**, tylko trafiają do `vad` jako początek nowego polecenia!
  - Wymóg wielokrotnych głośnych ramek (ignoruje kliknięcia, kaszel, krótkie echo).
  - Gdy Voice Lock jest aktywny i zarejestrowany: po zebraniu ~700 ms audio wywołuje `voiceLock.verify()` — **obcy głos nie przerywa TTS** (`barge_in_rejected`), głos właściciela przerywa i zachowuje słowa (`barge_in_accepted`).
  - `postTtsCooldownMs` działa tylko po naturalnym zakończeniu TTS (nie po świadomym barge-in).
  - Kliknięcie maskotki podczas `SPEAKING` wysyła `{ type: 'barge_in', reason: 'mascot_click' }`.

### I. Darmowe widzenie ekranu (Free Vision)
- Utworzono `modules/nexus-live/freeVisionTool.ts` i podpięto `see_screen` / `visual_click` do `groqLiveBrain.ts` (już się wywołuje jako fallback!).
- Przetestowano lokalnie w Ollama:
  - `qwen3-vl:2b` — wpadał w pętlę `thinking` (19.5 s na `"Cześć"`).
  - **`qwen3-vl:2b-instruct`** — zero pętli thinking; test OCR na Konstytucji RP (Art. 1–11): **~85–90% trafności** (super do przycisków/etykiet GUI, drobne literówki na gęstym druku prawnym).
  - Rozpoczęto pobieranie **`qwen3-vl:4b-instruct`** (~3.3 GB) dla lepszego lokalnego polskiego OCR i GUI.

---

## 4. Limity darmowe (stan na grudzień 2026)

| Element | Rozwiązanie | Limit (0 zł) | Uwagi |
| :--- | :--- | :--- | :--- |
| **STT** | RTX 2060 CUDA (`whisper-server.exe` + `large-v3-turbo-q5_0`) | **Bez limitu** | Lokalnie, ~0.5 s |
| **STT (zapas / telefon)** | Groq `whisper-large-v3-turbo` | 100 nagrań / dzień (max 2h, 10/min) | ~0.25 s w chmurze |
| **TTS** | Lokalny Piper (`pl_PL-gosia-medium` v1.0.0) | **Bez limitu** | 0 VRAM, ~71 ms infer |
| **TTS (zapas)** | Edge Neural (`pl-PL-ZofiaNeural`) / SAPI | Brak twardego limitu | Wymaga internetu (Edge) |
| **LLM #1** | Groq (`gpt-oss-120b`, `gpt-oss-20b`, `qwen3.8-27b`) | **300/dzień** (100/dzień i 10/min per model) | Płatny `gpt-oss-20b`: ~$0.075 / 1M tok. |
| **LLM #2 (zapas)** | Google AI Studio (`Gemini Flash` / `Flash-Lite`) | Darmowy limit dzienny per projekt | Reset o 9:00 rano w PL |
| **LLM #3 (zapas)** | OpenRouter Free | 50/dzień (20/min) | Często przeciążony (`429`) |
| **Vision** | Ollama `qwen3-vl:4b-instruct` → `2b-instruct` → OpenRouter Free | **Bez limitu lokalnie** | Zrzuty przez `LiveVisionService` (ochrona haseł/banków) |

---

## 5. Zweryfikowane testy

Ostatni pełny przebieg:
```text
npx vitest run tests/server/smartBargeIn.test.ts tests/server/voiceLockService.test.ts tests/server/liveVoiceReply.test.ts tests/server/groqLiveBrain.test.ts tests/server/liveInstantActions.test.ts tests/desktop/skydiveWidget.test.ts

Test Files  6 passed (6)
     Tests  26 passed (26)
```
*(Wcześniej także `tests/server/keyRotation429.test.ts` — zaliczony).*

Co potwierdzono na żywo:
- ✅ Utworzenie folderu `C:\Users\Asus\Desktop\Nexus` w **0.49 s**
- ✅ Otwarcie NotebookLM → kliknięcie w kafelek **`NexusBot`** w **0.34 s** (bez wyszukiwarki!)
- ✅ `browser_go_back` (**124 ms**), `browser_close_tab` (**18–59 ms**)
- ✅ Otwarcie YouTube → wyszukanie `Gemini Tutorial 2026` → kliknięcie i włączenie filmu (**368 ms**)
- ✅ Rotacja modeli Groq przy `429` bez gubienia rozmowy
- ✅ Czysty głos Pipera (bez trzasków, parzyste rozmiary WAV)
- ✅ Zero błędów `EPERM` od Vite i zero zombie-zadań `Nexus Core` przy starcie

---

## 6. Do dokończenia / najblisze kroki (TODO)

1. **Dokończyć poprawkę `browser_go_back()`** (`cdpBrowserActions.ts`) — przy `/notebook/<id>` wracać na `https://notebook.google.com/` (zamiast cofać na pustą kartę `about:blank` / `0` elementów).
2. **Dostroić Smart Barge-In** (`liveVoicePipeline.ts` + `live.js`) — obniżyć próg z `0.13` (3 ramki) na `Math.max(rmsThreshold * 1.8, 0.08)` (2 z 3 ramek), dodać log `barge_in_trigger_attempt`, oraz przy kliknięciu maskotki natychmiast wywoływać lokalne `stopTtsAudio()` (0 ms cisza).
3. **Ustawić pełną kaskadę w `freeVisionTool.ts`** — `qwen3-vl:4b-instruct` → `qwen3-vl:2b-instruct` → inne lokalne `*-vl*` → OpenRouter Free Vision (`qwen/qwen3.8-27b:free` → `google/gemma-4-31b-it:free` → `openrouter/free`), z `options: { num_ctx: 2048, temperature: 0.1 }`, `think: false` (ochrona 6 GB VRAM) oraz logami `free_vision_attempt` / `free_vision_failed` i fallbackiem `OPENROUTER_API_KEY` z `.env`.
4. **Dokończyć konfigurację Voice Lock** — potwierdzić instalację `sherpa-onnx-node` + `models/speaker/wespeaker_en_voxceleb_resnet34_LM.onnx`, nagrać 3 zdania (`Zarejestruj mój głos`), zmierzyć `score` dla własnego vs cudzego głosu i dostroić `voiceLockThreshold`.
5. **Bezpieczeństwo i higiena repo:**
   - Zrotować `GROQ_API_KEY` na `console.groq.com/keys` i zaktualizować `.env`.
   - Upewnić się, że w `.gitignore` są: `.env`, `data/chrome-profile/`, `data/owner-voiceprint.json`.
   - Usunąć ewentualny stary zduplikowany katalog `data/NexusChromeProfile/`.
6. **Drobne poprawki startowe i UI:**
   - Namierzyć źródło ostrzeżenia `whisper_model_fallback` (stara ścieżka `ggml-small.bin`) i potwierdzić `whisper_server_ready` już przy starcie serwera (zero czekania na 1. wiadomości).
   - Usunąć widoczną etykietę `orchestrator` przy `Nexus Core` (zostawiając `role: 'orchestrator'` w backendzie).
   - Dock z 2 czytelnymi skrótami: **Terminal (`>_`)** → `http://localhost:5173` oraz **NEXUS LIVE (Skydive)**.
   - Rozszerzenie `halted_on_restart` o status `paused` / **`Task halted`** na `localhost:5173` z przyciskami **`Resume`** / **`Cancel`** (ważne przy utracie połączenia w trakcie ważnego zadania).
   - Poprawić nachodzenie maskotki na kartę `USER_CONTROL` oraz ucinanie kart Live przy prawej krawędzi ekranu.
7. **Opcjonalna optymalizacja TTS:** trzymać `piper.exe` stale uruchomiony w tle (cięcie ~311 ms narzutu startu procesu: `~600 ms → ~100 ms`).

---

## 7. Architektura docelowa 24/7 (telefon + laptop + dostęp do plików)

```text
  [ Telefon (24/7) ] ──┐
                       ├──► [ HUB 24/7 (VPS / mały serwer) ]
  [ Przeglądarka ]  ───┘      • Mózg LLM, pamięć, historia, kolejka zadań
                              • Edge Neural TTS + Groq Whisper (gdy laptop śpi)
                                        ▲
                                        │ bezpieczne połączenie (Tailscale / WS)
                                        ▼
                         [ LAPTOP (Desktop Agent) ]
                              • Pliki na dysku, pulpit (Computer Use)
                              • Chrome Nexus (zalogowana sesja, CDP 9223)
                              • RTX 2060 (Whisper CUDA + Qwen3-VL)
```

- **Gdy laptop jest zamknięty:** rozmawiasz z agentem 24/7 z telefonu (PWA / Telegram), planujesz zadania w kolejce.
- **Gdy otwierasz laptopa:** Electron automatycznie łączy się z Hubem przez **Tailscale** i udostępnia pliki, pulpit, zalogowanego Chrome’a oraz RTX 2060.
- **Zasada architektoniczna już zachowana:** wszystko, co dotyka dysku i pulpitu, idzie przez kolejkę zadań (`handoffLiveToOrchestrator`) i narzędzia (`LiveToolBridge` / `liveInstantActions` / `cdpBrowserActions`), więc przeniesienie mózgu na serwer 24/7 nie wymaga przepisywania aplikacji od zera.