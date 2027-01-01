# Stan projektu NEXUS (`public-v1`) — tabela prawdy

Raport oparty o rzeczywiste uruchomienie `npm run verify:real` (bez mocków: zbudowany backend `dist-server/index.mjs` + zbudowany frontend `dist/` + prawdziwy Playwright Chromium na izolowanym katalogu tymczasowym) oraz znajomość kodu repozytorium.

**Wynik ostatniego `npm run verify:real` (99 s):**
- **`12 / 14` PASS**
- `pageerror: 0` | `console.error: 1` (`422` przy minimalnym payloadzie artefaktu) | `HTTP >= 500: 0` | `HTTP 404: 0`
- `npm run check:arch`: **OK** (281 ms, 789 plików) | `npm run doctor`: **OK** (126 ms)

## Legenda statusów
- 🟢 **Działa na żywo (zweryfikowane E2E)** — otwiera się i działa w prawdziwej przeglądarce bez błędów JS ani `500`.
- 🟡 **Działa częściowo / tylko lokalnie** — widok działa, ale pełna funkcja wymaga lokalnego środowiska (klucza API, `agy`, FFmpeg, Chrome CDP, Win32) albo była testowana głównie jednostkowo/mockami.
- 🔴 **Wykryto błąd / blokadę w E2E** — scenariusz `verify:real` nie przeszedł na surowo bez dodatkowych warunków.
- ⚪ **Niedokończone / atrapa (nie używać)** — brak pełnej implementacji lub świadomy zwrot `501`.

---

## Tabela wszystkich modułów

| Moduł | Co robi (prosto) | Status prawdziwy | Rekomendacja |
| --- | --- | --- | --- |
| **Czat i trwałość wątku (`F5`)** | Wysyłasz wiadomość do bota i rozmowa zostaje zapisana po odświeżeniu strony. | 🟢 Działa na żywo (zweryfikowane E2E) | **RDZEŃ (Koszyk 1)** |
| **Smart Router LLM + klucze API + rotacja** | Automatycznie przełącza modele i klucze API (etykiety kont, reset cooldownu, `gemini-4-hydrogen` / `gemini-helium`). | 🟡 Działa częściowo / tylko lokalnie *(wymaga prawdziwego klucza API)* | **RDZEŃ (Koszyk 1)** |
| **AntiGravity CLI (`agy`) — limity i priorytet** | Pozwala używać osobnej puli lokalnego CLI `agy` z limitami godz./dziennymi i cooldownem. | 🟡 Działa częściowo / tylko lokalnie *(w trybie `cloud` zwraca `503 unavailable_in_cloud`)* | **RDZEŃ (Koszyk 1, local)** |
| **Ustawienia (AI Providers, Głos, Integracje, Komendy, O aplikacji)** | Panel konfiguracji dostawców AI, sejfu kluczy, głosu i integracji. | 🟢 Działa na żywo (zweryfikowane E2E — wszystkie 5 zakładek OK) | **RDZEŃ (Koszyk 1)** |
| **Media Vault** | Biblioteka wygenerowanych i zapisanych plików z zabezpieczeniem przed duplikatami. | 🟢 Działa na żywo (zweryfikowane E2E — `GET /api/media` = `200`, UI OK) | **RDZEŃ (Koszyk 1)** |
| **Workflows (Canvas + CRUD)** | Tworzenie, zapisywanie i usuwanie schematów automatyzacji (`GET 200`, `POST 201`, `DELETE 200`). | 🟢 Działa na żywo (zweryfikowane E2E) | **RDZEŃ (Koszyk 1)** |
| **Generator Artefaktów (`HTML/MD/DOCX/XLSX/PPTX/PDF`)** | Tworzy gotowe dokumenty, raporty i prezentacje na podstawie tematu. | 🔴 Wykryto blokadę w E2E (`themes=200`, `POST /api/artifacts/generate` zwrócił `422` dla minimalnego payloadu bez pełnej treści/klucza AI) | **RDZEŃ (Koszyk 1)** — poprawić jasność walidacji / tryb szablonu offline |
| **Mission Control (`PERSISTENT`)** | Lista i uruchamianie wieloetapowych misji z blokadą równoległego startu. | 🟢 Działa na żywo (zweryfikowane otwarcie UI bez crasha; wykonanie wymaga klucza AI) | Schować pod **„Eksperymentalne”** |
| **Nauka (Learning Studio)** | Quizy i fiszki generowane z błędnych odpowiedzi. | 🟢 Działa na żywo (otwarcie UI bez crasha; generowanie treści wymaga klucza AI) | Schować pod **„Eksperymentalne”** |
| **Video Studio / Motion Studio** | Składanie materiałów wideo i animacji (FFmpeg / Gemini Pro Web). | 🟡 Działa częściowo / tylko lokalnie *(UI bez crasha; render wymaga FFmpeg/Chrome CDP)* | Schować pod **„Eksperymentalne”** |
| **Pulpit (`ComputerUsePanel` / Win32 `koffi`)** | Sterowanie oknami Windows i zrzutami ekranu (`split_pair`, `desk-mcp`). | 🟡 Działa częściowo / tylko lokalnie *(UI bez crasha; akcje tylko Windows `local`)* | Schować pod **„Eksperymentalne”** |
| **App Studio Lite** | Podgląd i uruchamianie prostych aplikacji HTML/JS w piaskownicy `<iframe>`. | 🟢 Działa na żywo (otwarcie UI bez crasha; `iframe` pojawia się dopiero po wyborze startera) | Schować pod **„Eksperymentalne”** |
| **NEXUS Live (głos + WS + odcisk głosu)** | Rozmowa głosowa na żywo przez WebSocket z opcjonalną ochroną odcisku głosu. | 🟡 Działa częściowo / tylko lokalnie *(w `cloud` WS zwraca `503 unavailable_in_cloud`)* | **RDZEŃ (local)** / ukryć w `cloud` |
| **Responsywność mobile (`390×844`)** | Aplikacja nie rozjeżdża się poziomo na małym ekranie. | 🟢 Działa na żywo (zweryfikowane E2E — brak overflow i crasha) | **RDZEŃ (Koszyk 1)** |
| **Tryb Cloud (`NEXUS_RUNTIME_MODE=cloud`)** | Uruchomienie aplikacji jako serwera WWW na Postgres/Neon. | 🔴 Wykryto blokadę w E2E (start bez prawdziwej bazy Postgres kończy się brakiem `/api/health`) | **RDZEŃ (infra)** — wymaga prawdziwego `DATABASE_URL` |
| **Dev Supervisor** | Automatyczny przegląd kodu i gałęzi Gita przez agenta. | ⚪ Niedokończone / atrapa (`501 Not Implemented` — uczciwy stub) | Nie używać / ukryć w UI |

---

## Podsumowanie decyzji upraszczających aplikację

1. **Zostawić jako RDZEŃ (Koszyk 1):**
   - Czat (z trwałością po `F5`), Smart Router (klucze API z etykietami + cooldowny + `agy` w trybie lokalnym), Ustawienia, Media Vault, Workflows (CRUD), Generator Artefaktów (po sprawdzeniu walidacji `422`), responsywny layout oraz zabezpieczenia `local|cloud`.
2. **Schować pod przełącznik „Eksperymentalne” (zostać w kodzie, nie zaśmiecać paska głównego):**
   - `Mission Control`, `Nauka (Learning Studio)`, `Video Studio / Motion Studio`, `App Studio Lite`, `Pulpit (Computer Use)`.
3. **Wyłączyć / ukryć do czasu dokończenia:**
   - `Dev Supervisor` (zwraca `501 Not Implemented`).
