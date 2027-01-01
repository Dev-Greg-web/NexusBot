import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const svgPath = path.join(rootDir, 'apps', 'frontend', 'public', 'favicon.svg');
const outDir = path.join(rootDir, 'docs', 'assets', 'social');

const rawSvg = fs.readFileSync(svgPath, 'utf8');

function inlineSvg(size) {
  return rawSvg
    .replace(/width="[^"]*"/, `width="${size}"`)
    .replace(/height="[^"]*"/, `height="${size}"`);
}

function buildAvatarHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 1024px;
      height: 1024px;
      overflow: hidden;
      background: #0B1120;
    }
    .canvas {
      position: relative;
      width: 1024px;
      height: 1024px;
      display: flex;
      align-items: center;
      justify-content: center;
      background:
        radial-gradient(circle at 28% 24%, rgba(37, 99, 235, 0.24) 0%, rgba(11, 17, 32, 0) 56%),
        radial-gradient(circle at 74% 76%, rgba(16, 185, 129, 0.22) 0%, rgba(11, 17, 32, 0) 56%),
        radial-gradient(circle at 50% 50%, #0F172A 0%, #0B1120 72%);
    }
    .grid {
      position: absolute;
      inset: 0;
      background-image:
        linear-gradient(rgba(148, 163, 184, 0.045) 1px, transparent 1px),
        linear-gradient(90deg, rgba(148, 163, 184, 0.045) 1px, transparent 1px);
      background-size: 64px 64px;
      mask-image: radial-gradient(circle at 50% 50%, rgba(0,0,0,0.9) 25%, rgba(0,0,0,0) 72%);
      -webkit-mask-image: radial-gradient(circle at 50% 50%, rgba(0,0,0,0.9) 25%, rgba(0,0,0,0) 72%);
    }
    .ring-outer {
      position: absolute;
      width: 880px;
      height: 880px;
      border-radius: 50%;
      border: 1.5px solid rgba(96, 165, 250, 0.14);
      box-shadow: inset 0 0 80px rgba(37, 99, 235, 0.06);
    }
    .ring-inner {
      position: absolute;
      width: 780px;
      height: 780px;
      border-radius: 50%;
      border: 1px solid rgba(52, 211, 153, 0.11);
    }
    .halo {
      position: absolute;
      width: 680px;
      height: 680px;
      border-radius: 50%;
      background: radial-gradient(circle, rgba(37, 99, 235, 0.24) 0%, rgba(16, 185, 129, 0.14) 48%, rgba(11, 17, 32, 0) 74%);
      filter: blur(28px);
    }
    .logo-wrap {
      position: relative;
      z-index: 2;
      width: 690px;
      height: 690px;
      display: flex;
      align-items: center;
      justify-content: center;
      filter: drop-shadow(0 28px 64px rgba(0, 0, 0, 0.55));
    }
    .logo-wrap svg {
      display: block;
      width: 690px;
      height: 690px;
    }
  </style>
</head>
<body>
  <div class="canvas">
    <div class="grid"></div>
    <div class="ring-outer"></div>
    <div class="ring-inner"></div>
    <div class="halo"></div>
    <div class="logo-wrap">
      ${inlineSvg(690)}
    </div>
  </div>
</body>
</html>`;
}

function buildBannerHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 2560px;
      height: 1440px;
      overflow: hidden;
      background: #0B1120;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;
    }
    .canvas {
      position: relative;
      width: 2560px;
      height: 1440px;
      display: flex;
      align-items: center;
      justify-content: center;
      background:
        radial-gradient(ellipse 1000px 620px at 26% 48%, rgba(37, 99, 235, 0.24) 0%, rgba(11, 17, 32, 0) 68%),
        radial-gradient(ellipse 980px 620px at 76% 54%, rgba(16, 185, 129, 0.20) 0%, rgba(11, 17, 32, 0) 68%),
        radial-gradient(ellipse 1800px 900px at 50% 50%, #0F172A 0%, #0B1120 74%);
    }
    .grid {
      position: absolute;
      inset: 0;
      background-image:
        linear-gradient(rgba(148, 163, 184, 0.05) 1px, transparent 1px),
        linear-gradient(90deg, rgba(148, 163, 184, 0.05) 1px, transparent 1px);
      background-size: 64px 64px;
      mask-image: radial-gradient(ellipse 82% 68% at 50% 50%, rgba(0,0,0,0.95) 20%, rgba(0,0,0,0) 80%);
      -webkit-mask-image: radial-gradient(ellipse 82% 68% at 50% 50%, rgba(0,0,0,0.95) 20%, rgba(0,0,0,0) 80%);
    }
    .desktop-lines {
      position: absolute;
      left: 0;
      right: 0;
      top: 508px;
      height: 423px;
      pointer-events: none;
    }
    .desktop-lines::before,
    .desktop-lines::after {
      content: "";
      position: absolute;
      left: 0;
      right: 0;
      height: 1px;
      background: linear-gradient(90deg,
        transparent 0%,
        rgba(37, 99, 235, 0.22) 22%,
        rgba(59, 130, 246, 0.16) 50%,
        rgba(16, 185, 129, 0.22) 78%,
        transparent 100%);
    }
    .desktop-lines::before { top: 0; }
    .desktop-lines::after { bottom: 0; }

    /* Decorative network traces outside safe center for TV / desktop polish */
    .decor-svg {
      position: absolute;
      inset: 0;
      width: 2560px;
      height: 1440px;
      pointer-events: none;
    }

    /* YouTube universal safe area: 1546 x 423 centered */
    .safe-area {
      position: relative;
      z-index: 2;
      width: 1546px;
      height: 423px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 54px;
      padding: 0 56px;
    }
    .logo-slot {
      position: relative;
      width: 244px;
      height: 244px;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .logo-halo {
      position: absolute;
      inset: -44px;
      border-radius: 50%;
      background: radial-gradient(circle, rgba(37, 99, 235, 0.34) 0%, rgba(16, 185, 129, 0.18) 50%, rgba(11, 17, 32, 0) 74%);
      filter: blur(22px);
    }
    .logo-slot svg {
      position: relative;
      z-index: 2;
      display: block;
      width: 244px;
      height: 244px;
      filter: drop-shadow(0 18px 40px rgba(0, 0, 0, 0.55));
    }
    .text-block {
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 18px;
      min-width: 0;
    }
    .brand-title {
      font-size: 112px;
      font-weight: 800;
      line-height: 1.02;
      letter-spacing: -0.032em;
      color: #F8FAFC;
      white-space: nowrap;
      text-shadow: 0 8px 32px rgba(0, 0, 0, 0.38);
    }
    .brand-title .accent {
      background: linear-gradient(110deg, #3B82F6 0%, #38BDF8 38%, #10B981 100%);
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
    }
    .brand-rule {
      width: 100%;
      height: 2px;
      background: linear-gradient(90deg, rgba(37, 99, 235, 0.85) 0%, rgba(16, 185, 129, 0.85) 58%, rgba(16, 185, 129, 0) 100%);
      border-radius: 2px;
    }
    .subtitle {
      display: flex;
      align-items: center;
      gap: 18px;
      font-size: 31px;
      font-weight: 500;
      letter-spacing: 0.015em;
      color: #CBD5E1;
      white-space: nowrap;
    }
    .subtitle .dot {
      color: #34D399;
      font-weight: 700;
      font-size: 30px;
      opacity: 0.9;
    }
    .subtitle .dot.blue {
      color: #60A5FA;
    }
  </style>
</head>
<body>
  <div class="canvas">
    <div class="grid"></div>
    <div class="desktop-lines"></div>

    <svg class="decor-svg" viewBox="0 0 2560 1440" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="trace-l" x1="0" y1="720" x2="500" y2="720" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#2563EB" stop-opacity="0" />
          <stop offset="100%" stop-color="#2563EB" stop-opacity="0.35" />
        </linearGradient>
        <linearGradient id="trace-r" x1="2060" y1="720" x2="2560" y2="720" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#10B981" stop-opacity="0.35" />
          <stop offset="100%" stop-color="#10B981" stop-opacity="0" />
        </linearGradient>
      </defs>

      <!-- Left ambient network lines -->
      <path d="M0 610H260L340 690H480" stroke="url(#trace-l)" stroke-width="2" />
      <path d="M0 830H220L300 750H460" stroke="url(#trace-l)" stroke-width="1.5" stroke-opacity="0.7" />
      <circle cx="260" cy="610" r="5" fill="#0B1120" stroke="#60A5FA" stroke-width="2" stroke-opacity="0.55" />
      <circle cx="340" cy="690" r="4" fill="#3B82F6" fill-opacity="0.45" />
      <circle cx="220" cy="830" r="4.5" fill="#0B1120" stroke="#3B82F6" stroke-width="2" stroke-opacity="0.45" />

      <!-- Right ambient network lines -->
      <path d="M2560 610H2300L2220 690H2080" stroke="url(#trace-r)" stroke-width="2" />
      <path d="M2560 830H2340L2260 750H2100" stroke="url(#trace-r)" stroke-width="1.5" stroke-opacity="0.7" />
      <circle cx="2300" cy="610" r="5" fill="#0B1120" stroke="#34D399" stroke-width="2" stroke-opacity="0.55" />
      <circle cx="2220" cy="690" r="4" fill="#10B981" fill-opacity="0.45" />
      <circle cx="2340" cy="830" r="4.5" fill="#0B1120" stroke="#10B981" stroke-width="2" stroke-opacity="0.45" />

      <!-- Very subtle outer TV-zone orbital arcs -->
      <circle cx="1280" cy="720" r="640" stroke="#2563EB" stroke-opacity="0.06" stroke-width="1.5" />
      <circle cx="1280" cy="720" r="820" stroke="#10B981" stroke-opacity="0.05" stroke-width="1.5" stroke-dasharray="10 14" />
    </svg>

    <div class="safe-area">
      <div class="logo-slot">
        <div class="logo-halo"></div>
        ${inlineSvg(244)}
      </div>
      <div class="text-block">
        <h1 class="brand-title">NexusBot<span class="accent">_Run</span></h1>
        <div class="brand-rule"></div>
        <div class="subtitle">
          <span>Local-First AI Workspace</span>
          <span class="dot blue">·</span>
          <span>5-Provider Fallback</span>
          <span class="dot">·</span>
          <span>Autonomous Missions</span>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

async function renderPng(browser, html, width, height, outputPath) {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 1,
  });
  await page.setContent(html, { waitUntil: 'load' });
  await page.screenshot({
    path: outputPath,
    type: 'png',
    fullPage: false,
    omitBackground: false,
  });
  await page.close();
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    const avatarPath = path.join(outDir, 'avatar-1024.png');
    const bannerPath = path.join(outDir, 'youtube-banner-2560x1440.png');

    await renderPng(browser, buildAvatarHtml(), 1024, 1024, avatarPath);
    await renderPng(browser, buildBannerHtml(), 2560, 1440, bannerPath);

    console.log('Generated:', avatarPath);
    console.log('Generated:', bannerPath);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
