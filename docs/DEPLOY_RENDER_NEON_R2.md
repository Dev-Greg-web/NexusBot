# Wdrożenie NEXUS w chmurze (Render Free + Neon PostgreSQL + Cloudflare R2)

Ten poradnik prowadzi krok po kroku przez uruchomienie NEXUS w trybie **24/7 za darmo** na:
- **Render (Free Web Service)** — hosting aplikacji i backendu (`Dockerfile` + `render.yaml`),
- **Neon (Free PostgreSQL)** — trwała baza danych (agenci, czaty, harmonogramy, pamięć, metadane plików),
- **Cloudflare R2 (Free Tier S3)** — trwały dysk na wygenerowane pliki (`PDF`, `DOCX`, `XLSX`, `PPTX`, `HTML`, `MD`, obrazy),
- **cron-job.org** — darmowy ping co 10 minut, żeby Render Free nie zasypiał.

> **Ważne:** Twój lokalny komputer nadal działa bez zmian (`NEXUS_RUNTIME_MODE=local`, SQLite + `data/media/`).

---

## Krok 1: Baza danych Neon PostgreSQL (`DATABASE_URL`)

1. Załóż konto na [neon.tech](https://neon.tech) i utwórz nowy projekt (region np. `Frankfurt / eu-central-1`).
2. Na ekranie głównym projektu kliknij **Connect**.
3. Skopiuj connection string (zaczyna się od `postgresql://...` i zawiera `?sslmode=require`).
4. Zapisz go — to Twoja wartość dla zmiennej **`DATABASE_URL`** na Renderze.
5. **Migracje tabel uruchamiają się automatycznie** przy pierwszym starcie serwera (`runCloudMigrationsIfNeeded()`). Nie musisz ręcznie uruchamiać żadnych zapytań SQL.

---

## Krok 2: Storage plików Cloudflare R2 (`R2_*`)

1. Załóż konto na [dash.cloudflare.com](https://dash.cloudflare.com).
2. W lewym menu wybierz **R2 Object Storage** → **Create bucket** (np. nazwa `nexus-media`).
3. W głównym panelu R2 skopiuj **Account ID** → to zmienna **`R2_ACCOUNT_ID`**.
4. Kliknij **Manage R2 API Tokens** → **Create API Token**:
   - uprawnienia: **Object Read & Write**,
   - ogranicz dostęp do utworzonego bucketa `nexus-media`.
5. Skopiuj wygenerowane:
   - **Access Key ID** → **`R2_ACCESS_KEY_ID`**,
   - **Secret Access Key** → **`R2_SECRET_ACCESS_KEY`**,
   - nazwę bucketa → **`R2_BUCKET_NAME`**.

- **Backblaze B2 (opcjonalna darmowa alternatywa S3 bez karty kredytowej):** ustaw `S3_ENDPOINT` (np. `https://s3.eu-central-003.backblazeb2.com`) oraz `S3_REGION` (np. `eu-central-003`) — wtedy `R2_ACCOUNT_ID` nie jest wymagane. `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` i `R2_BUCKET_NAME` uzupełnij kluczami aplikacji i nazwą bucketa z Backblaze B2.

---

## Krok 3: Wdrożenie na Render z `render.yaml` / GitHub

1. Wypchnij kod (branch `feat/cloud-render-neon-r2` lub `main`) na swoje repozytorium GitHub.
2. Wejdź na [dashboard.render.com](https://dashboard.render.com) → **New +** → **Blueprint**.
3. Wybierz repozytorium NEXUS — Render automatycznie wykryje plik `render.yaml`.
4. W formularzu (lub potem w zakładce **Environment**) uzupełnij wymagane zmienne:

| Zmienna | Skąd ją wziąć |
| --- | --- |
| `DATABASE_URL` | Neon → Connect (`postgresql://...?sslmode=require`) |
| `NEXUS_ADMIN_PASSWORD` | Twoje silne hasło do logowania w panelu chmurowym |
| `NEXUS_API_TOKEN` | Długi losowy token do wywołań API (`Authorization: Bearer ...`) |
| `NEXUS_ALLOWED_ORIGINS` | Adres aplikacji na Renderze, np. `https://nexus-bot.onrender.com` |
| `NEXUS_CRON_SECRET` | Losowy sekret do ewentualnych wywołań `POST /api/cron/tick` |
| `R2_ACCOUNT_ID` | Cloudflare → R2 → Account ID |
| `R2_ACCESS_KEY_ID` | Cloudflare → R2 API Token |
| `R2_SECRET_ACCESS_KEY` | Cloudflare → R2 API Token |
| `R2_BUCKET_NAME` | Nazwa bucketa R2 / Backblaze B2 (np. `nexus-media`) |
| `S3_ENDPOINT` | Opcjonalnie dla Backblaze B2 / innego S3 (np. `https://s3.eu-central-003.backblazeb2.com`); zastępuje `R2_ACCOUNT_ID` |
| `S3_REGION` | Opcjonalnie region S3 (domyślnie `auto`, np. `eu-central-003` dla B2) |
| `GEMINI_API_KEY` | Google AI Studio (opcjonalnie) |
| `GROQ_API_KEY` | console.groq.com (opcjonalnie) |
| `OPENROUTER_API_KEY` | openrouter.ai (opcjonalnie) |

> `NEXUS_RUNTIME_MODE=cloud` i `NODE_ENV=production` ustawią się automatycznie z `render.yaml`.
> Nie musisz wgrywać żadnego pliku `.nexus-secrets.enc.json` ani `.nexus-master.key`.

5. Kliknij **Apply** / **Deploy** i poczekaj na status **Live**.
6. Po uruchomieniu możesz sprawdzić:
   - `GET https://<twoja-apka>.onrender.com/api/health` — lekki publiczny status (`200 OK`),
   - `GET https://<twoja-apka>.onrender.com/api/health/deep` — pełny test połączenia z Neon + R2 (wymaga nagłówka `Authorization: Bearer <NEXUS_API_TOKEN>` lub zalogowanej sesji).

---

## Krok 4: Darmowy ping 24/7 przez `cron-job.org`

Darmowy plan Render Free usypia serwis po 15 minutach bez ruchu. Aby temu zapobiec:

1. Załóż darmowe konto na [cron-job.org](https://cron-job.org).
2. Kliknij **Create Cronjob**.
3. Ustaw:
   - **Title:** `NEXUS Keepalive`
   - **URL:** `https://<twoja-apka>.onrender.com/api/health`
   - **Execution schedule:** co **10 minut** (`*/10 * * * *`)
   - **Request method:** `GET`
4. Zapisz i włącz zadanie.

Endpoint `/api/health` jest publiczny, bardzo lekki (nie obciąża bazy Neon) i zwraca `200 OK`.

---

## Krok 5: Co działa w chmurze 24/7, a co zostaje lokalnie na Windows

| Funkcja | Chmura (Render) | Lokalnie (Windows) |
| --- | :---: | :---: |
| API, agenci, czat, routing AI (Gemini/Groq/OpenRouter) | ✅ 24/7 | ✅ |
| Harmonogramy (`scheduler`) i proaktywność (`proactive`) | ✅ 24/7 | ✅ |
| Trwała baza danych | ✅ Neon PostgreSQL | ✅ SQLite |
| Trwały zapis plików (`Media Vault`, dokumenty, artefakty) | ✅ Cloudflare R2 | ✅ `data/media/` |
| Generowanie `DOCX`, `XLSX`, `PPTX`, `HTML`, `MD`, `PDF` (fallback `reportlab` na 512 MB RAM) | ✅ | ✅ (+ Playwright) |
| `Electron Dock` (pływający overlay) | ❌ | ✅ |
| `desk-mcp` (sterowanie myszą, klawiaturą, oknami) | ❌ (`unavailable_in_cloud`) | ✅ |
| Natywny wybór folderu Windows (`FolderBrowserDialog`) | ❌ (`unavailable_in_cloud`) | ✅ |
| Lokalne binaria głosowe (`piper.exe`, `whisper-server.exe`) | ❌ (`unavailable_in_cloud`) | ✅ |
| Lokalna przeglądarka `Chrome CDP` | ❌ (`unavailable_in_cloud`) | ✅ |
| Lokalna `Ollama` (`127.0.0.1:11434`) | ❌ | ✅ |
| `PowerPoint COM` (`ppt_com_helper.py`) | ❌ | ✅ |

---

## Bezpieczeństwo
- W trybie `cloud` backend nasłuchuje na `0.0.0.0:${PORT}` i **blokuje wszystkie endpointy `/api/*`** (poza `/api/health` i `/api/auth/login`) bez ważnego tokenu (`Authorization: Bearer <NEXUS_API_TOKEN>`) lub sesji utworzonej przez `POST /api/auth/login` z `NEXUS_ADMIN_PASSWORD`.
- Żądania z obcych domen są blokowane przez `NEXUS_ALLOWED_ORIGINS`.
- Nigdy nie commituj pliku `.env` ani kluczy API do GitHub — używaj wyłącznie zmiennych środowiskowych w panelu Render.
