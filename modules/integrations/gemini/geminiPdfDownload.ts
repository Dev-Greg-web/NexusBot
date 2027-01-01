import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { validateApprovedPath } from '../../computer-use/localFileService.ts';
import { createDefaultStorageAdapter, getMediaSubdir, sanitizeFilename } from '../../media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../../media/vault/mediaVaultRepo.ts';
import { resolveVideoProjectsDir } from '../../motion-studio/projectStore.ts';
import type { GeminiCdpLike } from './geminiCdpActions.ts';
import { findLatestDownloadedFile } from './geminiStudioMedia.ts';

export interface DownloadGeminiPdfResult {
  ok: boolean;
  pdfPath?: string;
  sizeBytes?: number;
  mediaAssetId?: string;
  previewUrl?: string;
  downloadUrl?: string;
  source?: 'gemini_pdf';
  reason?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function setChromeDownloadBehavior(chrome: GeminiCdpLike, targetId: string, downloadPath: string): Promise<boolean> {
  if (!chrome.cdp.send) return false;
  const port = chrome.getStatus().port;
  try {
    await chrome.cdp.send(port, targetId, 'Browser.setDownloadBehavior', { behavior: 'allow', downloadPath, eventsEnabled: true }, 5_000);
    return true;
  } catch {
    try {
      await chrome.cdp.send(port, targetId, 'Page.setDownloadBehavior', { behavior: 'allow', downloadPath }, 5_000);
      return true;
    } catch {
      return false;
    }
  }
}

export async function triggerGeminiPdfDownload(chrome: GeminiCdpLike, targetId: string): Promise<{ clicked: boolean; kind?: string }> {
  try {
    const port = chrome.getStatus().port;
    const exportClicked = await chrome.cdp.evaluate<{ clicked?: boolean }>(port, targetId, `(() => {
      const btns = Array.from(document.querySelectorAll('button, [role="button"]'));
      const exp = btns.find((el) => {
        const txt = (el.textContent || '').trim();
        const aria = (el.getAttribute('aria-label') || '').trim();
        return /^(export|eksportuj)\\b/i.test(txt) || /\\b(export|eksportuj)\\b/i.test(aria);
      });
      if (exp && typeof exp.click === 'function') { exp.click(); return { clicked: true }; }
      return { clicked: false };
    })()`, 6_000);

    if (exportClicked?.clicked) {
      await sleep(400);
      const pdfItemClicked = await chrome.cdp.evaluate<{ clicked?: boolean }>(port, targetId, `(() => {
        const items = Array.from(document.querySelectorAll('[role="menuitem"], [role="option"], button, div'));
        const pdf = items.find((el) => /^PDF$/i.test((el.textContent || '').trim()) && !/drive/i.test((el.textContent || '').trim()));
        if (pdf && typeof pdf.click === 'function') { pdf.click(); return { clicked: true }; }
        return { clicked: false };
      })()`, 6_000);
      if (pdfItemClicked?.clicked) return { clicked: true, kind: 'export_dropdown_pdf' };
    }

    const fallback = await chrome.cdp.evaluate<{ clicked?: boolean; kind?: string }>(port, targetId, `(() => {
      const pdfLink = document.querySelector('a[href*=".pdf" i], a[download*=".pdf" i]');
      if (pdfLink && typeof pdfLink.click === 'function') { pdfLink.click(); return { clicked: true, kind: 'pdf_link' }; }
      const btns = Array.from(document.querySelectorAll('button, a, [role="button"], [role="menuitem"]'));
      const direct = btns.find((el) => /konwertuj\\s*czat\\s*na\\s*format\\s*pdf|export\\s*to\\s*pdf|download\\s*pdf|pobierz\\s*pdf/i.test(((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '')).trim()));
      if (direct && typeof direct.click === 'function') { direct.click(); return { clicked: true, kind: 'fallback_pdf_button' }; }
      return { clicked: false };
    })()`, 6_000);
    return { clicked: Boolean(fallback?.clicked), kind: fallback?.kind };
  } catch {
    return { clicked: false };
  }
}

function findFinishedPdf(dirs: string[], sinceMs: number): string | null {
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    const found = findLatestDownloadedFile(['.pdf'], sinceMs, dir);
    if (found && !found.toLowerCase().endsWith('.crdownload') && fs.existsSync(found) && fs.statSync(found).size > 0) {
      return found;
    }
  }
  return null;
}

export async function downloadAndStoreGeminiPdf(params: {
  chrome: GeminiCdpLike;
  targetId: string;
  projectId: string;
  topic: string;
  sinceMs: number;
  downloadsDir?: string;
  projectsBaseDir?: string;
  approvedDirs: string[];
  waitMs?: number;
  pollMs?: number;
}): Promise<DownloadGeminiPdfResult> {
  const rootDir = resolveVideoProjectsDir({ baseDir: params.projectsBaseDir });
  const projectDir = validateApprovedPath(path.join(rootDir, params.projectId), [rootDir]);
  fs.mkdirSync(projectDir, { recursive: true });

  await setChromeDownloadBehavior(params.chrome, params.targetId, projectDir);
  const clicked = await triggerGeminiPdfDownload(params.chrome, params.targetId);
  if (!clicked.clicked) return { ok: false, reason: 'pdf_download_button_not_found' };

  const waitMs = params.waitMs ?? 30_000;
  const pollMs = params.pollMs ?? 400;
  const deadline = Date.now() + waitMs;
  const searchDirs = [projectDir, ...(params.downloadsDir ? [params.downloadsDir] : [])];
  let downloaded: string | null = null;
  while (Date.now() < deadline) {
    downloaded = findFinishedPdf(searchDirs, params.sinceMs);
    if (!downloaded && !params.downloadsDir) downloaded = findLatestDownloadedFile(['.pdf'], params.sinceMs);
    if (downloaded && !downloaded.toLowerCase().endsWith('.crdownload') && fs.existsSync(downloaded) && fs.statSync(downloaded).size > 0) break;
    downloaded = null;
    await sleep(pollMs);
  }
  if (!downloaded) return { ok: false, reason: 'pdf_download_not_detected' };

  const safeSrc = validateApprovedPath(downloaded, Array.from(new Set([rootDir, projectDir, ...params.approvedDirs])));
  const destPath = validateApprovedPath(path.join(projectDir, 'Promptbook.pdf'), [rootDir]);
  if (path.resolve(safeSrc) !== path.resolve(destPath)) fs.copyFileSync(safeSrc, destPath);

  const bytes = fs.readFileSync(destPath);
  const storage = createDefaultStorageAdapter();
  const filename = `${sanitizeFilename(params.projectId).slice(0, 36)}_Promptbook.pdf`;
  const relativePath = path.posix.join(getMediaSubdir('document'), `${randomUUID().slice(0, 8)}_${filename}`);
  await storage.put(relativePath, bytes, 'application/pdf');
  const asset = new MediaVaultRepository(getDatabase()).create({
    kind: 'document', filename, mimeType: 'application/pdf', sizeBytes: bytes.byteLength,
    relativePath, storageProvider: storage.provider, prompt: `Promptbook: ${params.topic}`, provider: 'gemini-web-pro',
  });
  return {
    ok: true, pdfPath: destPath, sizeBytes: bytes.byteLength, mediaAssetId: asset.id,
    previewUrl: `/api/media/${asset.id}/preview`, downloadUrl: `/api/media/${asset.id}/download`, source: 'gemini_pdf',
  };
}

export async function deleteGeminiChatByUrl(
  chrome: GeminiCdpLike,
  targetId: string,
  chatUrl: string | undefined,
  deleteActiveFn: (c: GeminiCdpLike, tid: string) => Promise<{ ok: boolean; deleted: boolean; reason?: string }>,
): Promise<{ ok: boolean; deleted: boolean; reason?: string }> {
  if (!chatUrl) return deleteActiveFn(chrome, targetId);
  try {
    const port = chrome.getStatus().port;
    const current = await chrome.cdp.evaluate<string>(port, targetId, 'location.href', 4_000).catch(() => '');
    if (typeof current === 'string' && !current.includes(chatUrl) && chatUrl.startsWith('http')) {
      await chrome.cdp.evaluate(port, targetId, `location.href = ${JSON.stringify(chatUrl)}`, 4_000);
      await sleep(900);
    }
    return await deleteActiveFn(chrome, targetId);
  } catch (err) {
    return { ok: false, deleted: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
