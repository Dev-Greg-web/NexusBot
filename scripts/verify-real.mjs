import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const SERVER_ENTRY = path.join(ROOT, 'dist-server', 'index.mjs');
const DIST_INDEX = path.join(ROOT, 'dist', 'index.html');
const results = [];
const pageErrors = [];
const consoleErrors = [];
const http500s = [];
const http404s = [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const record = (step, ok, detail) => {
  results.push({ step, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${step} | ${detail}`);
};

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return true;
    } catch { /* retrying */ }
    await sleep(250);
  }
  return false;
}

function startServer(port, tmpDir, extraEnv = {}) {
  const env = {
    ...process.env,
    NEXUS_RUNTIME_MODE: 'local',
    NEXUS_SERVE_STATIC: '1',
    NEXUS_API_PORT: String(port),
    PORT: String(port),
    NEXUS_FRONTEND_URL: `http://127.0.0.1:${port}`,
    NEXUS_ALLOWED_ORIGINS: `http://127.0.0.1:${port},http://localhost:${port}`,
    NEXUS_DATA_DIR: tmpDir,
    NEXUS_MEDIA_DIR: path.join(tmpDir, 'media'),
    NEXUS_SECRETS_PATH: path.join(tmpDir, 'secrets.enc.json'),
    NEXUS_MASTER_KEY_PATH: path.join(tmpDir, 'master.key'),
    NEXUS_DB_PATH: path.join(tmpDir, 'nexus.db'),
    NEXUS_COMPANION_TOKEN_PATH: path.join(tmpDir, 'companion.token'),
    ...extraEnv,
  };
  return spawn(process.execPath, [SERVER_ENTRY], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
}

async function stopServer(child) {
  if (!child || child.killed) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 3000);
    child.once('exit', () => { clearTimeout(t); resolve(); });
  });
}

async function clickNav(page, label) {
  const btn = page.getByRole('button', { name: label, exact: true }).first();
  if (await btn.count()) {
    await btn.click({ timeout: 4000 });
    await sleep(350);
    return true;
  }
  return false;
}

async function hasErrorBoundary(page) {
  const bodyText = await page.locator('body').innerText().catch(() => '');
  return /coś poszło nie tak|something went wrong|unexpected error|error boundary/i.test(bodyText);
}

async function main() {
  const t0 = Date.now();
  if (!existsSync(SERVER_ENTRY) || !existsSync(DIST_INDEX)) {
    throw new Error('Brak buildu (dist/ lub dist-server/index.mjs). Uruchom najpierw: npm run build && npm run build:server');
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-verify-real-'));
  const localPort = await getFreePort();
  const localUrl = `http://127.0.0.1:${localPort}`;
  let localSrv = null;
  let cloudSrv = null;
  let browser = null;

  try {
    localSrv = startServer(localPort, tmpDir);
    const localUp = await waitForHealth(localUrl);
    record('Start backendu (local)', localUp, localUp ? localUrl : 'Serwer nie odpowiedział na /api/health');
    if (!localUp) return;

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('response', (res) => {
      if (res.status() >= 500) http500s.push(`${res.status()} ${res.url()}`);
      if (res.status() === 404 && !res.url().endsWith('favicon.ico')) http404s.push(`404 ${res.url()}`);
    });

    // 1. Start & Ekran główny Czatu
    const pe0 = pageErrors.length;
    await page.goto(localUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await sleep(1200);
    const mainText = await page.locator('body').innerText();
    const loadedOk = mainText.length > 40 && !(await hasErrorBoundary(page)) && pageErrors.length === pe0;
    record('Start & ekran główny Czatu', loadedOk, loadedOk ? `długość=${mainText.length} znaków` : 'ErrorBoundary lub pusty ekran');

    // 2. Czat (wysłanie wiadomości + F5)
    const msgInput = page.locator('textarea, input[placeholder*="Napisz"], input[placeholder*="Wiadomość"]').first();
    if (await msgInput.count()) {
      await msgInput.fill('Test E2E — krótka wiadomość');
      await msgInput.press('Enter');
      await sleep(1200);
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
      await sleep(1000);
      const afterReload = await page.locator('body').innerText();
      record('Czat (wysłanie + F5)', !(await hasErrorBoundary(page)), afterReload.includes('Test E2E') ? 'wiadomość przetrwała F5' : 'brak crasha (wiadomość mogła wymagać klucza lub nie zapisała się)');
    } else {
      record('Czat (wysłanie + F5)', false, 'Nie znaleziono pola input/textarea w czacie');
    }

    // 3. Generator Artefaktów (GET themes + POST /api/artifacts/generate HTML -> Media Vault)
    const artRes = await page.evaluate(async () => {
      const sRes = await fetch('/api/auth/session', { method: 'POST' });
      const { csrfToken } = await sRes.json();
      const headers = { 'Content-Type': 'application/json', 'X-Nexus-Csrf': csrfToken || '' };
      const themesRes = await fetch('/api/artifacts/themes');
      const createRes = await fetch('/api/artifacts/generate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          topic: 'Verify Real HTML Artifact',
          title: 'Verify Real HTML',
          format: 'html',
          skipAi: true,
          sections: [{ type: 'paragraph', heading: 'Test', text: 'E2E HTML content OK' }],
        }),
      });
      const createText = await createRes.text().catch(() => '');
      const mediaRes = await fetch('/api/media');
      const mediaData = await mediaRes.json().catch(() => ({}));
      return {
        themesStatus: themesRes.status,
        createStatus: createRes.status,
        okHint: createText.includes('"ok":true') || createText.includes('done'),
        mediaStatus: mediaRes.status,
        mediaCount: Array.isArray(mediaData?.assets) ? mediaData.assets.length : (Array.isArray(mediaData) ? mediaData.length : -1),
      };
    });
    const artOk = artRes.themesStatus === 200 && artRes.createStatus === 200 && artRes.okHint && artRes.mediaStatus === 200;
    record('Generator Artefaktów (API HTML)', artOk, `themes=${artRes.themesStatus}, POST /api/artifacts/generate=${artRes.createStatus} (ok=${artRes.okHint}), GET /api/media=${artRes.mediaStatus} (assets=${artRes.mediaCount})`);

    // 4. Media Vault UI
    const mvOk = (await clickNav(page, 'Media Vault')) && !(await hasErrorBoundary(page));
    record('Media Vault (UI)', mvOk, mvOk ? 'otwarto bez ErrorBoundary' : 'nie znaleziono przycisku lub błąd');

    // 5. Workflows UI + CRUD API (brak 404 / JS error)
    const wfNav = (await clickNav(page, 'Workflows')) && !(await hasErrorBoundary(page));
    const wfCrud = await page.evaluate(async () => {
      const sRes = await fetch('/api/auth/session', { method: 'POST' });
      const { csrfToken } = await sRes.json();
      const headers = { 'Content-Type': 'application/json', 'X-Nexus-Csrf': csrfToken || '' };
      const listRes = await fetch('/api/workflows');
      const postRes = await fetch('/api/workflows', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'E2E Verify WF', description: 'temp', nodes: [], edges: [] }),
      });
      const created = await postRes.json().catch(() => ({}));
      const wfId = created?.workflow?.id || created?.id;
      let delStatus = 0;
      if (wfId) {
        const dRes = await fetch(`/api/workflows/${encodeURIComponent(wfId)}`, { method: 'DELETE', headers });
        delStatus = dRes.status;
      }
      return { listStatus: listRes.status, postStatus: postRes.status, delStatus, wfId: wfId || null };
    });
    record('Workflows (UI + CRUD)', wfNav && wfCrud.listStatus === 200 && wfCrud.postStatus < 300 && (wfCrud.delStatus === 0 || wfCrud.delStatus < 300), `UI=${wfNav}, GET=${wfCrud.listStatus}, POST=${wfCrud.postStatus}, DEL=${wfCrud.delStatus}`);

    // 6. Mission Control / Learning / Video Studio / Pulpit
    for (const label of ['Mission Control', 'Nauka', 'Video Studio', 'Pulpit']) {
      const pe = pageErrors.length;
      const clicked = await clickNav(page, label);
      const ok = clicked && !(await hasErrorBoundary(page)) && pageErrors.length === pe;
      record(`Widok: ${label}`, ok, ok ? 'otwarto bez crasha' : `clicked=${clicked}, pageErrors+=${pageErrors.length - pe}`);
    }

    // 7. App Studio Lite
    await clickNav(page, 'Czat');
    const appStudioBtn = page.getByRole('button', { name: /App Studio/i }).first();
    if (await appStudioBtn.count()) {
      await appStudioBtn.click();
      await sleep(500);
      const hasIframe = (await page.locator('iframe').count()) > 0;
      record('App Studio Lite', !(await hasErrorBoundary(page)), hasIframe ? 'renderuje iframe bez crasha' : 'otwarto (brak iframe przed wyborem startera)');
      const closeBtn = page.getByRole('button', { name: /Zamknij|Close|×/i }).first();
      if (await closeBtn.count()) await closeBtn.click().catch(() => {});
      else await page.keyboard.press('Escape');
      await sleep(300);
    } else {
      record('App Studio Lite', false, 'Nie znaleziono przycisku App Studio');
    }

    // 8. Ustawienia (zakładki)
    const settingsBtn = page.getByRole('button', { name: 'Ustawienia' }).first();
    if (await settingsBtn.count()) {
      await settingsBtn.click();
      await sleep(400);
      const tabs = ['AI Providers', 'Głos', 'Integracje', 'Komendy głosowe', 'O aplikacji'];
      const failedTabs = [];
      for (const tab of tabs) {
        const tBtn = page.getByRole('button', { name: tab, exact: true }).first();
        if (await tBtn.count()) {
          await tBtn.click();
          await sleep(250);
          if (await hasErrorBoundary(page)) failedTabs.push(tab);
        } else {
          failedTabs.push(`${tab}(brak)`);
        }
      }
      record('Ustawienia (5 zakładek)', failedTabs.length === 0, failedTabs.length === 0 ? 'wszystkie 5 zakładek OK' : `błąd: ${failedTabs.join(', ')}`);
      await page.keyboard.press('Escape');
      await sleep(200);
    } else {
      record('Ustawienia (5 zakładek)', false, 'Nie znaleziono przycisku Ustawienia');
    }

    // 9. Responsywność mobile 390x844
    await page.setViewportSize({ width: 390, height: 844 });
    await sleep(300);
    const overflowX = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 4);
    record('Mobile 390×844', !(await hasErrorBoundary(page)) && !overflowX, overflowX ? 'wykryto poziomy overflow' : 'brak overflow i crasha');

    // 10. Symulacja NEXUS_RUNTIME_MODE=cloud
    const cloudPort = await getFreePort();
    const cloudUrl = `http://127.0.0.1:${cloudPort}`;
    const cloudTmp = path.join(tmpDir, 'cloud');
    cloudSrv = startServer(cloudPort, cloudTmp, {
      NEXUS_RUNTIME_MODE: 'cloud',
      NEXUS_DB_DRIVER: 'postgres',
      DATABASE_URL: 'postgresql://u:p@127.0.0.1:1/nonexistent',
      NEXUS_ADMIN_PASSWORD: 'verify-real-strong-password-123',
    });
    const cloudUp = await waitForHealth(cloudUrl, 10000);
    if (cloudUp) {
      const headRoot = await fetch(cloudUrl, { method: 'HEAD' });
      const loginBad = await fetch(`${cloudUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'wrong' }),
      });
      const pickFolder = await fetch(`${cloudUrl}/api/system/pick-folder`, { method: 'POST' });
      const no500 = headRoot.status < 500 && loginBad.status < 500 && pickFolder.status < 500;
      record('Tryb Cloud (smoke)', no500, `HEAD /=${headRoot.status}, /api/auth/login=${loginBad.status}, /api/system/pick-folder=${pickFolder.status}`);
    } else {
      record('Tryb Cloud (smoke)', false, 'Serwer cloud nie wstał na /api/health (brak połączenia PG lub błąd startu)');
    }
  } finally {
    await browser?.close().catch(() => {});
    await stopServer(localSrv);
    await stopServer(cloudSrv);
    rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\n=== PODSUMOWANIE verify:real (${Math.round((Date.now() - t0) / 1000)}s) ===`);
  const passed = results.filter((r) => r.ok).length;
  console.log(`Wynik: ${passed}/${results.length} PASS`);
  console.log(`pageerror: ${pageErrors.length} | console.error: ${consoleErrors.length} | HTTP>=500: ${http500s.length} | HTTP 404: ${http404s.length}`);
  if (pageErrors.length) console.log('pageerror:', pageErrors.slice(0, 10));
  if (consoleErrors.length) console.log('console.error:', consoleErrors.slice(0, 10));
  if (http500s.length) console.log('HTTP>=500:', http500s.slice(0, 10));
  if (http404s.length) console.log('HTTP 404:', http404s.slice(0, 10));
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

main().catch((err) => {
  console.error('FATAL verify:real:', err);
  process.exit(1);
});
