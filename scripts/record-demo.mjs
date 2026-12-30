import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const PORT = 8791;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ROOT = process.cwd();
const DEMO_DIR = path.join(ROOT, 'data', 'demo');
const DEMO_DB = path.join(DEMO_DIR, 'nexus-demo.db');
const DEMO_MEDIA = path.join(DEMO_DIR, 'media');
const OUT_DIR = path.join(ROOT, 'docs', 'assets');
const VIDEO_TMP = path.join(ROOT, 'tmp', 'demo-video');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHealth(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return true;
    } catch { /* retry */ }
    await sleep(300);
  }
  return false;
}

async function clickFirstVisible(page, selectors, timeout = 3500) {
  for (const sel of selectors) {
    try {
      const loc = page.locator(sel).first();
      if (await loc.isVisible({ timeout })) {
        await loc.click({ timeout: 3000 });
        return sel;
      }
    } catch { /* try next */ }
  }
  return null;
}

async function main() {
  if (!existsSync(DEMO_DB)) {
    throw new Error(`Demo DB missing at ${DEMO_DB}. Run 'npx tsx scripts/seed-demo.ts' first.`);
  }
  mkdirSync(OUT_DIR, { recursive: true });
  if (existsSync(VIDEO_TMP)) rmSync(VIDEO_TMP, { recursive: true, force: true });
  mkdirSync(VIDEO_TMP, { recursive: true });

  const server = spawn(process.execPath, [path.join(ROOT, 'dist-server', 'index.mjs')], {
    env: {
      ...process.env,
      NEXUS_DEMO_MODE: 'true',
      NEXUS_SERVE_STATIC: '1',
      NEXUS_API_PORT: String(PORT),
      NEXUS_DATA_DIR: DEMO_DIR,
      NEXUS_DB_PATH: DEMO_DB,
      NEXUS_MEDIA_DIR: DEMO_MEDIA,
    },
    stdio: 'pipe',
  });
  server.stderr?.on('data', (d) => {
    const s = String(d).trim();
    if (s && !/ExperimentalWarning/.test(s)) console.error('[demo-server]', s);
  });

  const startedAt = Date.now();
  let browser;
  let videoPath = null;
  try {
    const ready = await waitForHealth(BASE_URL);
    if (!ready) throw new Error(`Demo backend did not become healthy on ${BASE_URL}`);
    console.log(`[record] Demo backend ready on ${BASE_URL}`);

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      recordVideo: { dir: VIDEO_TMP, size: { width: 1280, height: 800 } },
    });
    const page = await context.newPage();
    await page.goto(BASE_URL, { waitUntil: 'networkidle', timeout: 25_000 }).catch(() => {});
    await sleep(4000);

    // Scene 1: Dashboard / bot bar
    await page.screenshot({ path: path.join(OUT_DIR, '01-dashboard.png') });
    console.log('[record] Scene 1 saved: 01-dashboard.png');
    await sleep(2500);

    // Scene 2: Open chat / Dual-Bot view
    const hit2 = await clickFirstVisible(page, [
      'button:has-text("Vega Strategy")',
      'text=Vega Strategy',
      'button:has-text("Atlas Research")',
      'text=Atlas Research',
    ]);
    await sleep(2000);
    await clickFirstVisible(page, [
      'button:has-text("Porównaj")',
      'button[title*="Porównaj" i]',
      'button:has-text("Dual")',
      'text=Synteza obu botów',
    ], 1500);
    await sleep(3000);
    await page.screenshot({ path: path.join(OUT_DIR, '02-dual-bot.png') });
    console.log(`[record] Scene 2 saved: 02-dual-bot.png (clicked=${hit2 ?? 'none'})`);
    await sleep(2500);

    // Scene 3: Generuj artefakt modal (2-col Live Preview + Watermark "DEMO" + theme)
    await clickFirstVisible(page, [
      'button[aria-label*="akcje" i]',
      'button[title*="akcje" i]',
      'button[aria-label*="Dodaj" i]',
      'button[title*="Dodaj" i]',
      'form button:has(svg.lucide-plus)',
      'button:has(svg.lucide-plus)',
    ], 2500);
    await sleep(900);
    await clickFirstVisible(page, [
      'button[role="menuitem"]:has-text("Generuj artefakt")',
      'button:has-text("Generuj artefakt")',
    ], 2500);
    await sleep(2000);
    const dialog = page.locator('[role="dialog"][aria-label="Generuj artefakt"]');
    if (await dialog.isVisible({ timeout: 2500 }).catch(() => false)) {
      const wmToggle = dialog.locator('input[type="checkbox"]').last();
      await wmToggle.check().catch(() => {});
      await sleep(600);
      const wmInput = dialog.locator('input[placeholder*="POUFNE" i], input[placeholder*="znak" i], input[placeholder*="tekst" i]').first();
      if (await wmInput.isVisible({ timeout: 1000 }).catch(() => false)) {
        await wmInput.fill('DEMO');
      }
      await clickFirstVisible(page, [
        '[role="dialog"] button:has-text("Emerald")',
        '[role="dialog"] button:has-text("Nordic")',
        '[role="dialog"] button:has-text("Crimson")',
      ], 1200);
      await sleep(1800);
    }
    await page.screenshot({ path: path.join(OUT_DIR, '03-artifact-preview.png') });
    console.log('[record] Scene 3 saved: 03-artifact-preview.png');
    await sleep(2500);
    await clickFirstVisible(page, [
      '[role="dialog"] button:has-text("Anuluj")',
      '[role="dialog"] button:has(svg.lucide-x)',
      '[role="dialog"] button[aria-label*="Zamknij" i]',
    ], 1500);
    await page.keyboard.press('Escape');
    await sleep(800);

    // Scene 4: Workflows editor (Research -> PDF -> Quiz)
    await clickFirstVisible(page, [
      'button[aria-label="Workflows"]',
      'button[title="Workflows"]',
      'button:has-text("Workflows")',
      'nav button:nth-of-type(2)',
    ], 2500);
    await sleep(2500);
    await clickFirstVisible(page, ['text=Research → PDF → Quiz', 'text=Research'], 2000);
    await sleep(3000);
    await page.screenshot({ path: path.join(OUT_DIR, '04-workflows.png') });
    console.log('[record] Scene 4 saved: 04-workflows.png');
    await sleep(2500);

    // Scene 5: Zaplanowane -> expand completed PERSISTENT mission report
    await clickFirstVisible(page, [
      'button[aria-label="Zaplanowane"]',
      'button[title="Zaplanowane"]',
      'button:has-text("Zaplanowane")',
    ], 2500);
    await sleep(2500);
    await clickFirstVisible(page, [
      'button:has-text("Raport")',
      'button:has-text("Szczegóły")',
      'text=Audyt gotowości wdrożeniowej Q4',
      'button:has-text("Zobacz raport")',
    ], 2000);
    await sleep(3000);
    await page.screenshot({ path: path.join(OUT_DIR, '05-persistent-report.png') });
    console.log('[record] Scene 5 saved: 05-persistent-report.png');
    await sleep(2500);

    // Scene 6: Media Vault -> preview demo-kalkulator-roi.html (or PDF)
    await clickFirstVisible(page, [
      'button[aria-label="Media Vault"]',
      'button[title="Media Vault"]',
      'button:has-text("Media Vault")',
    ], 2500);
    await sleep(2500);
    const htmlCard = page.locator('div', { hasText: 'demo-kalkulator-roi.html' }).filter({ has: page.locator('button:has-text("Podgląd")') }).last();
    if (await htmlCard.isVisible({ timeout: 2000 }).catch(() => false)) {
      await htmlCard.locator('button:has-text("Podgląd")').first().click({ timeout: 3000 }).catch(() => {});
    } else {
      await clickFirstVisible(page, ['button:has-text("Podgląd")'], 2000);
    }
    await sleep(3500);
    await page.screenshot({ path: path.join(OUT_DIR, '06-media-vault.png') });
    console.log('[record] Scene 6 saved: 06-media-vault.png');
    await sleep(2500);

    await context.close();
    const files = readdirSync(VIDEO_TMP).filter((f) => f.endsWith('.webm'));
    if (files.length > 0) {
      videoPath = path.join(VIDEO_TMP, files[0]);
      copyFileSync(videoPath, path.join(OUT_DIR, 'nexus-demo.webm'));
    }
    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(`[record] DONE elapsed=${elapsedSec}s video=${Boolean(videoPath)}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (!server.killed) {
      try { server.kill('SIGTERM'); } catch { /* noop */ }
    }
    if (existsSync(VIDEO_TMP)) rmSync(VIDEO_TMP, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[record] FAILED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
