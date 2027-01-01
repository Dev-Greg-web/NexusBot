import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runProcessAsync } from '../../../shared/runtime/asyncExec.ts';
import { discoverVideoEnvironment } from '../../media/video/resolveDiscovery.ts';
import { validateApprovedPath } from '../../computer-use/localFileService.ts';
import { pasteAndSubmitGeminiPrompt, type GeminiCdpLike } from './geminiCdpActions.ts';
import { setChromeDownloadBehavior } from './geminiPdfDownload.ts';

const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a']);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function ensureProjectDownloadDir(
  chrome: GeminiCdpLike,
  targetId: string,
  downloadDir: string,
): Promise<boolean> {
  try {
    fs.mkdirSync(downloadDir, { recursive: true });
    return await setChromeDownloadBehavior(chrome, targetId, downloadDir);
  } catch {
    return false;
  }
}

export function pickMusicFromLibrary(
  projectDir: string,
  rootDir: string,
  libraryDir = path.resolve(process.cwd(), 'data', 'music-library'),
): string | null {
  try {
    if (!fs.existsSync(libraryDir)) return null;
    const files = fs.readdirSync(libraryDir, { withFileTypes: true })
      .filter((e) => e.isFile() && AUDIO_EXTS.has(path.extname(e.name).toLowerCase()))
      .map((e) => path.join(libraryDir, e.name));
    if (files.length === 0) return null;

    const usagePath = path.join(libraryDir, '.usage.json');
    let usage: Record<string, number> = {};
    try {
      if (fs.existsSync(usagePath)) usage = JSON.parse(fs.readFileSync(usagePath, 'utf8')) as Record<string, number>;
    } catch { usage = {}; }

    // Pick least recently used file (0 = never used)
    files.sort((a, b) => (usage[path.basename(a)] ?? 0) - (usage[path.basename(b)] ?? 0));
    const chosen = files[0];
    const ext = path.extname(chosen).toLowerCase() || '.mp3';
    const dest = validateApprovedPath(path.join(projectDir, 'audio', `lyria${ext}`), [rootDir]);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(chosen, dest);

    usage[path.basename(chosen)] = Date.now();
    try { fs.writeFileSync(usagePath, JSON.stringify(usage, null, 2), 'utf8'); } catch { /* non-fatal */ }
    return dest;
  } catch {
    return null;
  }
}

export async function waitForDownloadedFile(
  extensions: string[],
  sinceMs: number,
  searchDirs: string[],
  timeoutMs: number,
  pollMs = 1_000,
): Promise<string | null> {
  const exts = new Set(extensions.map((e) => e.toLowerCase()));
  const deadline = Date.now() + timeoutMs;
  const lastSizes = new Map<string, number>();

  while (Date.now() < deadline) {
    for (const dir of searchDirs) {
      if (!dir || !fs.existsSync(dir)) continue;
      let entries: fs.Dirent[] = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const lower = entry.name.toLowerCase();
        if (lower.endsWith('.crdownload') || lower.endsWith('.tmp') || lower.endsWith('.part')) continue;
        if (!exts.has(path.extname(lower))) continue;
        const full = path.join(dir, entry.name);
        try {
          const st = fs.statSync(full);
          if (st.mtimeMs < sinceMs || st.size <= 0) continue;
          const prev = lastSizes.get(full);
          if (prev !== undefined && prev === st.size) return full;
          lastSizes.set(full, st.size);
        } catch { /* file may be mid-rename */ }
      }
    }
    await sleep(pollMs);
  }
  return null;
}

async function trySelectCreateMusicTool(chrome: GeminiCdpLike, targetId: string): Promise<boolean> {
  const port = chrome.getStatus().port;
  try {
    await chrome.cdp.evaluate(port, targetId, `document.querySelector('button[aria-label="Upload & tools"]')?.click()`, 4_000).catch(() => {});
    await sleep(300);
    const hit = await chrome.cdp.evaluate<{ clicked?: boolean }>(port, targetId, `(() => {
      const find = () => [...document.querySelectorAll('gem-menu-item, [role="menuitem"], button')]
        .find((el) => /create music|utwórz muzykę|lyria/i.test(((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '')).trim()));
      const direct = find();
      if (direct && typeof direct.click === 'function') { direct.click(); return { clicked: true }; }
      const more = [...document.querySelectorAll('gem-menu-item, [role="menuitem"]')]
        .find((el) => /^(more|więcej)$/i.test((el.textContent || '').trim()));
      if (more) { more.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true })); more.click?.(); }
      return { clicked: false };
    })()`, 4_000).catch(() => ({ clicked: false }));
    if (hit?.clicked) { await sleep(250); return true; }
    await sleep(300);
    const sub = await chrome.cdp.evaluate<{ clicked?: boolean }>(port, targetId, `(() => {
      const el = [...document.querySelectorAll('gem-menu-item, [role="menuitem"], button')]
        .find((i) => /create music|utwórz muzykę|lyria/i.test(((i.textContent || '') + ' ' + (i.getAttribute('aria-label') || '')).trim()));
      if (el && typeof el.click === 'function') { el.click(); return { clicked: true }; }
      return { clicked: false };
    })()`, 4_000).catch(() => ({ clicked: false }));
    if (sub?.clicked) { await sleep(250); return true; }
    await chrome.cdp.send?.(port, targetId, 'Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, 2_000).catch(() => {});
    await chrome.cdp.send?.(port, targetId, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, 2_000).catch(() => {});
    return false;
  } catch { return false; }
}

async function tryFetchAudioBlobToFile(chrome: GeminiCdpLike, targetId: string, dest: string, minBytes: number): Promise<boolean> {
  const port = chrome.getStatus().port;
  try {
    const out = await chrome.cdp.evaluate<{ b64?: string; src?: string } | null>(port, targetId, `(async () => {
      const media = [...document.querySelectorAll('generated-music video, generated-music audio, audio')].pop();
      const src = media?.currentSrc || media?.src || media?.querySelector('source')?.src;
      if (!src) return null;
      const res = await fetch(src, { credentials: 'include' });
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return { b64: btoa(bin), src };
    })()`, 25_000).catch(() => null);
    if (!out?.b64) return false;
    const data = Buffer.from(out.b64, 'base64');
    if (data.length < minBytes) return false;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const isMp4 = data.subarray(4, 8).toString('ascii') === 'ftyp' || /\.mp4(\?|$)/i.test(out.src ?? '');
    if (isMp4) {
      const tmpMp4 = path.join(path.dirname(dest), 'lyria_source.mp4');
      fs.writeFileSync(tmpMp4, data);
      try {
        const ffmpegBin = discoverVideoEnvironment().ffmpegPath ?? 'ffmpeg';
        await runProcessAsync(ffmpegBin, ['-y', '-i', tmpMp4, '-vn', '-acodec', 'libmp3lame', '-q:a', '2', dest], { timeoutMs: 60_000 });
      } finally {
        try { fs.unlinkSync(tmpMp4); } catch { /* non-fatal */ }
      }
      return fs.existsSync(dest) && fs.statSync(dest).size >= minBytes;
    }
    fs.writeFileSync(dest, data);
    return true;
  } catch { return false; }
}

export async function tryAutoGenerateLyriaAudio(params: {
  chrome: GeminiCdpLike;
  targetId: string;
  musicPrompt: string;
  projectDir: string;
  rootDir: string;
  downloadsDir?: string;
  timeoutMs?: number;
  pollMs?: number;
  minBytes?: number;
  editorWaitTimeoutMs?: number;
}): Promise<{ ok: boolean; musicPath?: string; reason?: string }> {
  const rawPrompt = params.musicPrompt.trim();
  if (!rawPrompt) return { ok: false, reason: 'missing_lyria_prompt' };

  const dlDir = path.join(params.projectDir, 'audio');
  fs.mkdirSync(dlDir, { recursive: true });
  await setChromeDownloadBehavior(params.chrome, params.targetId, dlDir);
  const usedTool = await trySelectCreateMusicTool(params.chrome, params.targetId);
  const prompt = usedTool ? rawPrompt : `Create an instrumental music track using Lyria 3.5:\n\n${rawPrompt}`;
  const sinceMs = Date.now() - 2_000;

  const sent = await pasteAndSubmitGeminiPrompt(params.chrome, params.targetId, prompt, {
    waitTimeoutMs: params.editorWaitTimeoutMs ?? 15_000, verifyTimeoutMs: 8_000,
  });
  if (!sent.submitted) return { ok: false, reason: sent.reason ?? 'lyria_submit_failed' };

  const timeoutMs = params.timeoutMs ?? 120_000;
  const pollMs = params.pollMs ?? 1_500;
  const minBytes = params.minBytes ?? 50 * 1024;
  const deadline = Date.now() + timeoutMs;
  const port = params.chrome.getStatus().port;
  const searchDirs = [dlDir, params.downloadsDir ?? path.join(os.homedir(), 'Downloads')];
  const fallbackDest = validateApprovedPath(path.join(dlDir, 'lyria.mp3'), [params.rootDir]);

  while (Date.now() < deadline) {
    const ready = await params.chrome.cdp.evaluate<{ generating?: boolean; hasAudio?: boolean }>(port, params.targetId, `(() => {
      const stop = document.querySelector('button[aria-label*="Stop" i], button[aria-label*="Zatrzymaj" i]');
      const generating = Boolean(stop && stop.offsetParent !== null);
      const hasAudio = Boolean(document.querySelector('generated-music video, generated-music audio, audio'));
      const dl = [...document.querySelectorAll('button, a[download]')].find((b) => {
        const label = ((b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')).toLowerCase();
        return /(download|pobierz)/.test(label) && (hasAudio || /audio|mp3|wav|track|music/.test(label));
      });
      if (!generating && dl && !dl.dataset.nxClicked && typeof dl.click === 'function') { dl.dataset.nxClicked = '1'; dl.click(); }
      return { generating, hasAudio };
    })()`, 4_000).catch(() => ({ generating: true, hasAudio: false }));

    const found = await waitForDownloadedFile(['.mp3', '.wav', '.m4a'], sinceMs, searchDirs, Math.min(pollMs, 400), 200);
    if (found && fs.statSync(found).size >= minBytes) {
      const ext = path.extname(found).toLowerCase() || '.mp3';
      const dest = validateApprovedPath(path.join(dlDir, `lyria${ext}`), [params.rootDir]);
      if (path.resolve(found) !== path.resolve(dest)) fs.copyFileSync(found, dest);
      return { ok: true, musicPath: dest };
    }
    if (!ready?.generating && ready?.hasAudio && (await tryFetchAudioBlobToFile(params.chrome, params.targetId, fallbackDest, minBytes))) {
      return { ok: true, musicPath: fallbackDest };
    }
    await sleep(pollMs);
  }
  return { ok: false, reason: 'lyria_audio_download_timeout' };
}

export const generateAndDownloadLyriaMusic = tryAutoGenerateLyriaAudio;

export async function resolveAutonomousStage2Music(params: {
  musicMode: string;
  customMusicPath?: string;
  musicPrompt?: string;
  chrome: GeminiCdpLike;
  targetId: string;
  projectDir: string;
  rootDir: string;
  downloadsDir?: string;
  musicLibraryDir?: string;
  lyriaWaitTimeoutMs?: number;
  autoLyriaGenerate?: typeof tryAutoGenerateLyriaAudio;
}): Promise<{ ok: boolean; musicPath?: string; reason?: string }> {
  if (params.musicMode === 'none') return { ok: true };
  if (params.musicMode === 'custom_upload' || params.musicMode === 'custom_file') {
    return params.customMusicPath ? { ok: true, musicPath: params.customMusicPath } : { ok: false, reason: 'missing_custom_music' };
  }
  if (params.musicMode === 'music_library') {
    const picked = pickMusicFromLibrary(params.projectDir, params.rootDir, params.musicLibraryDir);
    return picked ? { ok: true, musicPath: picked } : { ok: false, reason: 'music_library_empty' };
  }
  if (params.musicMode === 'lyria_web') {
    const fn = params.autoLyriaGenerate ?? tryAutoGenerateLyriaAudio;
    return fn({
      chrome: params.chrome, targetId: params.targetId, musicPrompt: params.musicPrompt ?? '',
      projectDir: params.projectDir, rootDir: params.rootDir, downloadsDir: params.downloadsDir, timeoutMs: params.lyriaWaitTimeoutMs,
    });
  }
  return { ok: false, reason: 'unknown_music_mode' };
}
