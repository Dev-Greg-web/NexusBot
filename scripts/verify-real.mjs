import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { runSuiteLiveAndMcp } from './verify-suites/suiteLiveAndMcp.mjs';
import { runSuiteBotsChatCanvas } from './verify-suites/suiteBotsChatCanvas.mjs';
import { runSuiteArtifactsAndVault } from './verify-suites/suiteArtifactsAndVault.mjs';
import { runSuiteWorkflowsDag } from './verify-suites/suiteWorkflowsDag.mjs';
import { runSuiteVideoMissionsAppStudio } from './verify-suites/suiteVideoMissionsAppStudio.mjs';
import { runSuiteSettingsAndCloud } from './verify-suites/suiteSettingsAndCloud.mjs';

const IS_FULL = process.argv.includes('--full');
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
      srv.close(() => resolve(typeof addr === 'object' && addr ? addr.port : 0));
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
    } catch { /* retry */ }
    await sleep(250);
  }
  return false;
}

function startServer(port, tmpDir, extraEnv = {}, cwdOverride = ROOT) {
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
  return spawn(process.execPath, [SERVER_ENTRY], { cwd: cwdOverride, env, stdio: ['ignore', 'pipe', 'pipe'] });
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
    await sleep(300);
    return true;
  }
  return false;
}

async function hasErrorBoundary(page) {
  const bodyText = await page.locator('body').innerText().catch(() => '');
  return /coś poszło nie tak|something went wrong|unexpected error|error boundary/i.test(bodyText);
}

async function testCloudFailClosed(tmpDir) {
  const port = await getFreePort();
  const cloudDir = mkdtempSync(path.join(tmpDir, 'cloud-'));
  const child = startServer(port, cloudDir, {
    NEXUS_RUNTIME_MODE: 'cloud',
    NEXUS_DB_DRIVER: 'postgres',
    DATABASE_URL: '',
    NEXUS_ADMIN_PASSWORD: 'verify-real-strong-password-123',
  }, cloudDir);
  let stderr = '';
  child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
  const exitCode = await new Promise((resolve) => {
    const t = setTimeout(() => { stopServer(child); resolve('timeout'); }, 8000);
    child.once('exit', (code) => { clearTimeout(t); resolve(code); });
  });
  const ok = exitCode !== 0 && exitCode !== 'timeout' && /DATABASE_URL/i.test(stderr);
  record('Tryb Cloud fail-closed (bez DATABASE_URL)', ok, ok ? `odrzucono start (exit=${exitCode}, wymóg DATABASE_URL)` : `exit=${exitCode}, stderr=${stderr.slice(0, 180)}`);
}

async function main() {
  const t0 = Date.now();
  if (!existsSync(SERVER_ENTRY) || !existsSync(DIST_INDEX)) {
    throw new Error('Brak buildu (dist/ lub dist-server/index.mjs). Uruchom: npm run build && npm run build:server');
  }
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-verify-real-'));
  const localPort = await getFreePort();
  const localUrl = `http://127.0.0.1:${localPort}`;
  let localSrv = null;
  let browser = null;

  try {
    localSrv = startServer(localPort, tmpDir);
    const localUp = await waitForHealth(localUrl);
    record('Start backendu (local)', localUp, localUp ? localUrl : 'Brak odpowiedzi /api/health');
    if (!localUp) return;

    browser = await chromium.launch({ headless: true });
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('response', (res) => {
      if (res.status() >= 500) http500s.push(`${res.status()} ${res.url()}`);
      if (res.status() === 404 && !res.url().endsWith('favicon.ico')) http404s.push(`404 ${res.url()}`);
    });

    // 1. Start & Ekran główny Czatu
    const pe0 = pageErrors.length;
    await page.goto(localUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await sleep(1200);
    const mainText = await page.locator('body').innerText();
    const coreHidden = (await page.getByRole('button', { name: 'Video Studio', exact: true }).count()) === 0;
    record('Start & ekran główny Czatu (Rdzeń domyślnie)', mainText.length > 40 && !(await hasErrorBoundary(page)) && pageErrors.length === pe0 && coreHidden, `długość=${mainText.length}, betaDomyślnieUkryte=${coreHidden}`);

    // 2. Czat (wysłanie + F5)
    const msgInput = page.locator('textarea, input[placeholder*="Napisz"], input[placeholder*="Wiadomość"]').first();
    if (await msgInput.count()) {
      await msgInput.fill('Test E2E — krótka wiadomość');
      await msgInput.press('Enter');
      await sleep(1000);
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
      await sleep(1000);
      const afterReload = await page.locator('body').innerText();
      record('Czat (wysłanie + F5)', !(await hasErrorBoundary(page)), afterReload.includes('Test E2E') ? 'wiadomość przetrwała F5' : 'brak crasha');
    } else {
      record('Czat (wysłanie + F5)', false, 'Nie znaleziono pola input/textarea');
    }

    // 3. Generator Artefaktów (poprawny minimalny HTML >= 140 znaków + download HTTP 200)
    const artRes = await page.evaluate(async () => {
      const sRes = await fetch('/api/auth/session', { method: 'POST' });
      const { csrfToken } = await sRes.json();
      const headers = { 'Content-Type': 'application/json', 'X-Nexus-Csrf': csrfToken || '' };
      const themesRes = await fetch('/api/artifacts/themes');
      const longText = 'To jest poprawna, wystarczająco długa sekcja testowa wygenerowana przez prawdziwy test E2E Playwright bez użycia zewnętrznych kluczy AI. Sprawdza ona pełny zapis pliku HTML do Media Vault oraz jego faktyczne pobranie z backendu.';
      const createRes = await fetch('/api/artifacts/generate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          topic: 'Verify Real HTML Artifact',
          title: 'Verify Real HTML',
          format: 'html',
          sections: [{ type: 'paragraph', heading: 'Weryfikacja E2E', text: longText }],
        }),
      });
      const createData = await createRes.json().catch(() => ({}));
      const mediaRes = await fetch('/api/media');
      const mediaData = await mediaRes.json().catch(() => ({}));
      const items = Array.isArray(mediaData?.items) ? mediaData.items : (Array.isArray(mediaData?.assets) ? mediaData.assets : []);
      const firstId = items[0]?.id || createData?.mediaAssetId;
      let downloadStatus = 0;
      if (firstId) {
        const dlRes = await fetch(`/api/media/${encodeURIComponent(firstId)}/download`);
        downloadStatus = dlRes.status;
      }
      return { themesStatus: themesRes.status, createStatus: createRes.status, ok: Boolean(createData?.ok), mediaStatus: mediaRes.status, mediaCount: items.length, downloadStatus };
    });
    const artOk = artRes.themesStatus === 200 && (artRes.createStatus === 200 || artRes.createStatus === 201) && artRes.ok && artRes.mediaStatus === 200 && artRes.downloadStatus === 200;
    record('Generator Artefaktów (HTML + Vault download)', artOk, `themes=${artRes.themesStatus}, gen=${artRes.createStatus}, media=${artRes.mediaStatus}(${artRes.mediaCount}), dl=${artRes.downloadStatus}`);

    // 4. Media Vault UI
    const mvOk = (await clickNav(page, 'Media Vault')) && !(await hasErrorBoundary(page));
    record('Media Vault (UI)', mvOk, mvOk ? 'otwarto bez ErrorBoundary' : 'błąd otwarcia');

    // 5. Workflows UI + CRUD API
    const wfNav = (await clickNav(page, 'Workflows')) && !(await hasErrorBoundary(page));
    const wfCrud = await page.evaluate(async () => {
      const sRes = await fetch('/api/auth/session', { method: 'POST' });
      const { csrfToken } = await sRes.json();
      const headers = { 'Content-Type': 'application/json', 'X-Nexus-Csrf': csrfToken || '' };
      const listRes = await fetch('/api/workflows');
      const postRes = await fetch('/api/workflows', { method: 'POST', headers, body: JSON.stringify({ name: 'E2E Verify WF', description: 'temp', nodes: [], edges: [] }) });
      const created = await postRes.json().catch(() => ({}));
      const wfId = created?.workflow?.id || created?.id;
      const delStatus = wfId ? (await fetch(`/api/workflows/${encodeURIComponent(wfId)}`, { method: 'DELETE', headers })).status : 0;
      return { listStatus: listRes.status, postStatus: postRes.status, delStatus };
    });
    record('Workflows (UI + CRUD)', wfNav && wfCrud.listStatus === 200 && wfCrud.postStatus < 300 && wfCrud.delStatus < 300, `UI=${wfNav}, GET=${wfCrud.listStatus}, POST=${wfCrud.postStatus}, DEL=${wfCrud.delStatus}`);

    // 6. Ustawienia (5 zakładek) + włączenie funkcji eksperymentalnych (Beta)
    const settingsBtn = page.getByRole('button', { name: 'Ustawienia' }).first();
    await settingsBtn.click();
    await sleep(350);
    const tabs = ['AI Providers', 'Głos', 'Integracje', 'Komendy głosowe', 'O aplikacji'];
    const failedTabs = [];
    for (const tab of tabs) {
      const tBtn = page.getByRole('button', { name: tab, exact: true }).first();
      if (await tBtn.count()) {
        await tBtn.click();
        await sleep(200);
        if (await hasErrorBoundary(page)) failedTabs.push(tab);
      } else failedTabs.push(`${tab}(brak)`);
    }
    const betaToggle = page.getByLabel(/Pokaż funkcje eksperymentalne/i).first();
    const betaFound = await betaToggle.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false);
    if (betaFound) await betaToggle.check({ force: true });
    await sleep(300);
    const betaChecked = betaFound && (await betaToggle.isChecked().catch(() => false));
    record('Ustawienia (5 zakładek + przełącznik Beta)', failedTabs.length === 0 && betaChecked, failedTabs.length === 0 && betaChecked ? 'wszystkie 5 zakładek OK + włączono Beta' : `błąd: tabs=[${failedTabs.join(', ')}], betaFound=${betaFound}, betaChecked=${betaChecked}`);
    await page.keyboard.press('Escape');
    await sleep(250);

    // 7. Widoki eksperymentalne (teraz widoczne natychmiast bez F5!)
    for (const label of ['Mission Control', 'Nauka', 'Video Studio', 'Pulpit']) {
      const pe = pageErrors.length;
      const clicked = await clickNav(page, label);
      record(`Widok (Beta): ${label}`, clicked && !(await hasErrorBoundary(page)) && pageErrors.length === pe, clicked ? 'otwarto bez crasha' : 'nie pojawił się po włączeniu Beta');
    }

    // 8. App Studio Lite
    await clickNav(page, 'Czat');
    const appStudioBtn = page.getByRole('button', { name: /App Studio/i }).first();
    if (await appStudioBtn.count()) {
      await appStudioBtn.click();
      await sleep(400);
      record('App Studio Lite (Beta)', !(await hasErrorBoundary(page)), 'otwarto bez crasha');
      const closeBtn = page.getByRole('button', { name: /Zamknij|Close|×/i }).first();
      if (await closeBtn.count()) await closeBtn.click().catch(() => {}); else await page.keyboard.press('Escape');
      await sleep(200);
    } else {
      record('App Studio Lite (Beta)', false, 'Nie znaleziono przycisku App Studio po włączeniu Beta');
    }

    // 9. Responsywność mobile 390x844
    await page.setViewportSize({ width: 390, height: 844 });
    await sleep(250);
    const overflowX = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 4);
    record('Mobile 390×844', !(await hasErrorBoundary(page)) && !overflowX, overflowX ? 'wykryto poziomy overflow' : 'brak overflow i crasha');

    // 10. Opcjonalne 6 modularnych suitów dla npm run verify:full
    if (IS_FULL) {
      const ctx = { browser, page, localUrl, localPort, tmpDir, record, pageErrors };
      await runSuiteLiveAndMcp(ctx);
      await runSuiteBotsChatCanvas(ctx);
      await runSuiteArtifactsAndVault(ctx);
      await runSuiteWorkflowsDag(ctx);
      await runSuiteVideoMissionsAppStudio(ctx);
      await runSuiteSettingsAndCloud(ctx);
    }

    // 11. Tryb Cloud fail-closed bez DATABASE_URL
    await testCloudFailClosed(tmpDir);
  } finally {
    await browser?.close().catch(() => {});
    await stopServer(localSrv);
    rmSync(tmpDir, { recursive: true, force: true });
  }

  const d = Math.round((Date.now() - t0) / 1000), passed = results.filter((r) => r.ok).length, label = IS_FULL ? 'verify:full' : 'verify:real';
  if (IS_FULL) {
    mkdirSync(path.join(ROOT, 'data'), { recursive: true });
    writeFileSync(path.join(ROOT, 'data', 'last-verify-report.json'), JSON.stringify({ mode: label, timestamp: new Date().toISOString(), durationSec: d, passed, total: results.length, pageErrors: pageErrors.length, consoleErrors: consoleErrors.length, http500s: http500s.length, http404s: http404s.length, results }, null, 2));
  }
  console.log(`\n=== PODSUMOWANIE ${label} (${d}s) ===\nWynik: ${passed}/${results.length} PASS`);
  console.log(`pageerror: ${pageErrors.length} | console.error: ${consoleErrors.length} | HTTP>=500: ${http500s.length} | HTTP 404: ${http404s.length}`);
  if (pageErrors.length) console.log('pageerror:', pageErrors.slice(0, 10));
  if (consoleErrors.length) console.log('console.error:', consoleErrors.slice(0, 10));
  if (http500s.length) console.log('HTTP>=500:', http500s.slice(0, 10));
  if (http404s.length) console.log('HTTP 404:', http404s.slice(0, 10));
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

main().catch((err) => { console.error('FATAL verify:real:', err); process.exit(1); });
