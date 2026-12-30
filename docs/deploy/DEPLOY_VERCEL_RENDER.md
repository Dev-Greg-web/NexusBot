# NEXUS 2.0 — Hybrid 24/7 Deploy (Vercel + Render Free + cron-job.org)

1. **Frontend (Vercel Free):**
   - Import the repo in Vercel (`vercel.json` is preconfigured: `npm run build` → `dist/`).
   - Point API calls to your Render backend URL.

2. **Backend (Render Free — Docker):**
   - Create a Web Service from `render.yaml` (`Dockerfile` includes Node + Python 3 + `ffmpeg` + document/presentation packages).
   - Set secret env vars:
     - `NEXUS_REQUIRE_AUTH=1`
     - `NEXUS_CRON_SECRET=<strong random secret>`
     - `NEXUS_ALLOWED_ORIGIN=https://<your-app>.vercel.app`
     - `NEXUS_MEDIA_DIR=/app/data/media`

3. **Keep-alive & Proactive Pulse (`cron-job.org` Free):**
   - Create a cron job every 12 minutes:
     - Method: `POST`
     - URL: `https://<your-backend>.onrender.com/api/cron/tick`
     - Header: `X-Nexus-Cron-Secret: <NEXUS_CRON_SECRET>`

4. **Persistent storage (recommended on Render Free):**
   - **Database:** Turso (libSQL Free) so SQLite data survives container restarts.
   - **Media Vault:** Cloudflare R2 (10 GB free) or Supabase Storage (1 GB free) for 24/7 phone access.

5. **Local PC Node (when laptop is on):**
   - Hosts local-only tools: `google-flow-kit`, NotebookLM pipeline, `desk-mcp`, ComfyUI (`http://127.0.0.1:8188`), and `agy`/`codex` CLI.
