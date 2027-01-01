import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateApprovedPath } from '../../computer-use/localFileService.ts';
import type { GeminiCdpLike } from './geminiCdpActions.ts';
import { setChromeDownloadBehavior } from './geminiPdfDownload.ts';
import { waitForDownloadedFile } from './geminiAutonomous.ts';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function clickVideoDownloadButton(chrome: GeminiCdpLike, targetId: string): Promise<boolean> {
  const port = chrome.getStatus().port;
  const res = await chrome.cdp.evaluate<{ clicked?: boolean }>(
    port,
    targetId,
    `(() => {
      const videos = [...document.querySelectorAll('generated-file video, generated-video video, video-player video, video')]
        .filter((v) => !v.closest('generated-music'));
      const video = videos[videos.length - 1];
      if (!video) return { clicked: false };
      const container = video.closest('video-player, generated-file, generated-video, response-element') || video.parentElement;
      if (container) {
        container.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        container.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        container.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
      }
      const btns = container ? [...container.querySelectorAll('button, a[download]')] : [];
      const byAria = btns.find((b) => {
        const label = ((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '')).toLowerCase();
        return /(download|pobierz|save)/.test(label) && !/(code|track)/.test(label);
      });
      const muteBtn = btns.find((b) => /(mute|wycisz|volume|audio)/.test((b.getAttribute('aria-label') || '').toLowerCase()));
      const siblingLeft = muteBtn ? btns.find((b) => {
        if (b === muteBtn) return false;
        const r1 = b.getBoundingClientRect();
        const r2 = muteBtn.getBoundingClientRect();
        return r1.width > 0 && r2.width > 0 && Math.abs(r1.top - r2.top) < 24 && r1.right <= r2.left + 12;
      }) : undefined;
      const bySvg = btns.find((b) => {
        const svg = b.querySelector('svg');
        if (!svg) return false;
        const html = svg.innerHTML.toLowerCase();
        return html.includes('download') || html.includes('arrow');
      });
      const target = byAria || siblingLeft || bySvg;
      if (target && !target.dataset.nxDlClicked && typeof target.click === 'function') {
        target.dataset.nxDlClicked = '1';
        target.click();
        return { clicked: true };
      }
      return { clicked: false };
    })()`,
    5_000,
  ).catch(() => ({ clicked: false }));
  return Boolean(res?.clicked);
}

async function fetchVideoBlobToFile(chrome: GeminiCdpLike, targetId: string, dest: string, minBytes: number): Promise<boolean> {
  const port = chrome.getStatus().port;
  try {
    const out = await chrome.cdp.evaluate<{ b64?: string } | null>(
      port,
      targetId,
      `(async () => {
        const videos = [...document.querySelectorAll('generated-file video, generated-video video, video-player video, video')]
          .filter((v) => !v.closest('generated-music'));
        const video = videos[videos.length - 1];
        const src = video?.currentSrc || video?.src || video?.querySelector('source')?.src;
        if (!src || (!src.startsWith('http') && !src.startsWith('blob:'))) return null;
        const res = await fetch(src, { credentials: 'include' });
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return { b64: btoa(bin) };
      })()`,
      45_000,
    ).catch(() => null);
    if (!out?.b64) return false;
    const data = Buffer.from(out.b64, 'base64');
    if (data.length < minBytes) return false;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
    return true;
  } catch {
    return false;
  }
}

export async function downloadGeminiTaskVideoMp4(params: {
  chrome: GeminiCdpLike;
  targetId: string;
  projectDir: string;
  rootDir: string;
  downloadsDir?: string;
  timeoutMs?: number;
  pollMs?: number;
  clickWaitMs?: number;
  minBytes?: number;
}): Promise<string | null> {
  const videoDir = path.join(params.projectDir, 'video');
  fs.mkdirSync(videoDir, { recursive: true });
  await setChromeDownloadBehavior(params.chrome, params.targetId, videoDir);

  const timeoutMs = params.timeoutMs ?? 300_000;
  const pollMs = params.pollMs ?? 1_500;
  const clickWaitMs = params.clickWaitMs ?? 8_000;
  const minBytes = params.minBytes ?? 100 * 1024;
  const sinceMs = Date.now() - 2_000;
  const deadline = Date.now() + timeoutMs;
  const searchDirs = [videoDir, params.downloadsDir ?? path.join(os.homedir(), 'Downloads')];
  const fallbackDest = validateApprovedPath(path.join(videoDir, 'output.mp4'), [params.rootDir]);
  let clickedAt: number | null = null;

  while (Date.now() < deadline) {
    const generating = await params.chrome.cdp.evaluate<boolean>(
      params.chrome.getStatus().port,
      params.targetId,
      `Boolean((() => { const s = document.querySelector('button[aria-label*="Stop" i], button[aria-label*="Zatrzymaj" i]'); return s && s.offsetParent !== null; })())`,
      3_000,
    ).catch(() => false);

    if (!generating && clickedAt === null) {
      if (await clickVideoDownloadButton(params.chrome, params.targetId)) clickedAt = Date.now();
    }

    const found = await waitForDownloadedFile(['.mp4', '.mov', '.webm'], sinceMs, searchDirs, Math.min(pollMs, 500), 250);
    if (found && fs.statSync(found).size >= minBytes) return found;

    if (!generating && clickedAt !== null && Date.now() - clickedAt >= clickWaitMs) {
      if (await fetchVideoBlobToFile(params.chrome, params.targetId, fallbackDest, minBytes)) return fallbackDest;
      clickedAt = null;
    }
    if (!generating && clickedAt === null) {
      if (await fetchVideoBlobToFile(params.chrome, params.targetId, fallbackDest, minBytes)) return fallbackDest;
    }
    await sleep(pollMs);
  }
  return null;
}
