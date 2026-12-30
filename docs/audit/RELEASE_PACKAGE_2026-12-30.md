# NEXUS — Paczka Release & Deploy (2026-12-30)

Wszystkie elementy Paczki 2 zostały wygenerowane i zweryfikowane po uzyskaniu werdyktu **`GO`** w [`docs/audit/PRE_DEPLOY_MASTER_AUDIT_2026-12-30.md`](PRE_DEPLOY_MASTER_AUDIT_2026-12-30.md).

## 1. Wygenerowane artefakty Paczki 2

### Dokumentacja
- **`README.md`** — pełny opis projektu NEXUS, lista funkcji, diagram architektury Mermaid, osadzony GIF demo + 6 zrzutów ekranu, szybki start lokalny, instrukcja trybu demo, skrót wdrożenia chmurowego (`docs/DEPLOY_RENDER_NEON_R2.md`), instrukcja budowy instalatora `.exe` oraz sekcja *English Quick Reference*.

### Bezpieczny Tryb Demo (odizolowany, zero sekretów)
- **`modules/artifacts/artifactService.ts`** — respektuje `NEXUS_DATA_DIR`.
- **`scripts/demoData.ts`** (217 linii) — 5 botów demo (aktywne modele Gemini/OpenRouter), 2 wątki czatu (w tym Dual-Bot z `Synteza obu botów`), 2 workflowy (`Research → PDF → Quiz`), 1 ukończona misja `PERSISTENT` z 3-warstwowym raportem Markdown, 2 zaplanowane zadania, 1 przewodnik Learning Studio.
- **`scripts/seed-demo.ts`** (272 linii) — twarda blokada przed nadpisaniem `data/nexus.db`; seeduje `data/demo/nexus-demo.db`, `data/demo/media/` i `data/demo/artifacts/`; generuje 3 realne artefakty zarejestrowane w Demo Media Vault (`demo-raport-q4.pdf`, `demo-kalkulator-roi.html`, `demo-plan-wdrozenia.docx`).
- **`scripts/run-demo.mjs`** (53 linii) — uruchamia backend (`:8788`, `NEXUS_DEMO_MODE=true`) + frontend Vite z obsługą bezpiecznego zamykania.
- **`tests/server/demoMode.test.ts`** (48 linii) — testuje blokadę przed `data/nexus.db`, pełny seed w izolowanym katalogu i brak sekretów.

**Uruchomienie trybu demo:**
```powershell
npm run seed:demo   # opcjonalnie (run-demo.mjs robi to automatycznie przy pierwszym starcie)
npm run demo
```

### Demo wideo, GIF i zrzuty ekranu (`docs/assets/`, nagrane wyłącznie z trybu demo)
- **`scripts/record-demo.mjs`** (212 linii) — skrypt Playwright nagrywający 6 scen na izolowanym backendzie `:8791`.
- `docs/assets/nexus-demo.webm` (`4 808 843 B`, `1280×800`, VP9, `51.56s`)
- `docs/assets/nexus-demo.gif` (`6 205 158 B`, `960×600`, 6 fps palette-optimized, `51.50s`)
- `docs/assets/01-dashboard.png` (`97 140 B`)
- `docs/assets/02-dual-bot.png` (`84 718 B`)
- `docs/assets/03-artifact-preview.png` (`90 985 B` — Live Preview, `Nordic Ice`, watermark `DEMO`)
- `docs/assets/04-workflows.png` (`172 765 B` — DAG `Research → PDF → Quiz`)
- `docs/assets/05-persistent-report.png` (`48 369 B` — ukończona misja `PERSISTENT` + raport)
- `docs/assets/06-media-vault.png` (`171 515 B` — podgląd `demo-kalkulator-roi.html` w Media Vault)

### Instalator Windows `.exe` (`electron-builder`)
- **`release/NEXUS-Setup-0.1.0.exe`** (`135.45 MB`, niepodpisany instalator NSIS, skrót na pulpicie i w menu Start, wybór katalogu instalacji).
- **`dist-server/index.mjs`** (`2.1 MB`, bundle `esbuild`, zweryfikowany samodzielnym startem: `GET /api/health` → `200`, `GET /` → `200`).
- **`apps/backend/index.ts`** (278 linii) — obsługa `NEXUS_SERVE_STATIC=1`.
- **`apps/desktop/backendLauncher.cjs`** (87 linii) — wybór wolnego portu (preferuje `8787`), start `dist-server/index.mjs` z `ELECTRON_RUN_AS_NODE=1` i `NEXUS_DATA_DIR=%APPDATA%/NEXUS/data`, czyste zamknięcie drzewa procesów przy wyjściu.
- **`apps/desktop/packagedMain.cjs`** (87 linii) — single-instance lock, główne okno BrowserWindow, zasobnik systemowy.
- **`apps/desktop/assets/icon.png`** (`20 KB`) i **`apps/desktop/assets/icon.ico`** (`40 KB`, 16–256 px).
- **`electron-builder.yml`** (46 linii) — wyklucza `data/**`, `.env*`, `.nexus-*`, `tests/**`, `tmp/**`, `docs/**`, `reports/**`, `*.zip`, `*.log`, `chrome-profile/**`.
- **Audyt zawartości `release/win-unpacked/resources/app`:** wyłącznie `apps`, `dist`, `dist-server`, `node_modules`, `scripts`, `package.json`; **`BAD_ENTRIES: NONE`, `ZIP_COUNT: 0`**.
- **`.gitignore`:** dodane `dist-server` i `release/`.

**Przebudowa instalatora `.exe`:**
```powershell
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
npm run build:exe
```

## 2. Końcowa weryfikacja (świeże uruchomienie po zmianach Paczki 2)

| Sprawdzenie | Status | Wynik |
|---|---|---|
| `npm run typecheck:server` | **PASS** | exit `0` (`5.7s`) |
| `npm run build` | **PASS** | exit `0`, `1860 modules transformed` (`4.20s` / `3.98s`) |
| `npm run test:fast` | **PASS** | **`178 passed (178)` plików, `884 passed (884)` testów** (`361.36s`) |
| Ciężkie suity (`npm test`, 16 plików) | **PASS** | `16 passed (16)` plików, `130 passed (130)` testów (`213.54s`, audyt Paczki 1) |
| `npm run verify:release` | **PASS** | 7/7 checks PASS (w tym `No raw fetch(/api/ outside apiClient` 201 plików, `document_engine.py PDF smoke` 42 931 B, `presentation_engine.py PPTX smoke` 30 806 B, `ARCHITECTURE.md import integrity` 381 plików / 0 broken imports) |
| Izolacja bazy użytkownika | **PASS** | Backup w `data/backups/nexus-pre-audit-2026-12-30.db`; `data/nexus.db` bez rekordów `[AUDIT-*]` |

## 3. Ograniczenia środowiskowe (`BLOCKED_ENV`) i opcjonalne kroki ręczne

1. **Podpis cyfrowy `.exe` (SmartScreen):** instalator `NEXUS-Setup-0.1.0.exe` jest niepodpisany (`CSC_IDENTITY_AUTO_DISCOVERY=false`), ponieważ brak certyfikatu code-signing.
2. **Computer Use (okna OS / Electron):** środowisko uruchomieniowe zgłasza `ENOENT: StorageGuard.cs` (raporty diagnostyczne `9a315d957a7d00ffe8398321`, `006ece0e2379b5d8127e0347`, `03f5c27f00c99c36b1845cda`).
3. **Zewnętrzne usługi opcjonalne:** lokalna `Ollama` wyłączona (`127.0.0.1:11434`), `ComfyUI` offline (`127.0.0.1:8188`), `NotebookLM`/`Google Flow`/`desk-mcp` wymagają ręcznego połączenia/logowania.
4. **Higiena repo (opcjonalne):** w repo istnieją wcześniej śledzone archiwa `*.zip` (np. `apps.zip`, `modules.zip`, `scripts.zip`, `shared.zip`) oraz 0-bajtowy plik `vite` — nie były usuwane automatycznie.
