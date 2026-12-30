import { fetchWithRetry, safeParseJsonResponse } from '../../../shared/providers/apiRetry.ts';
import { DEFAULT_ACTIVE_GEMINI_MODEL } from '../../../shared/providers/deprecatedModels.ts';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { getSecret } from '../../../shared/security/secrets.ts';
import { appLifecycleManager } from '../../computer-use/appLifecycleManager.ts';
import { chromeAuthBarrier } from '../../browser/chromeAuthBarrier.ts';
import { chromeSessionManager } from '../../browser/chromeSessionManager.ts';
import type { ComputerToolResult } from '../../../shared/contracts/computerUseTypes.ts';
import { deskMcpManager } from '../../computer-use/deskMcpManager.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import { validateApprovedPath } from '../../computer-use/localFileService.ts';
import { GEMINI_WEB_URL } from './geminiTools.ts';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const MAX_INLINE_FILE_BYTES = 12 * 1024 * 1024;
const TEXT_EXTS = new Set(['.txt', '.md', '.json', '.csv', '.html', '.xml', '.js', '.ts', '.tsx', '.py', '.css', '.yaml', '.yml']);
const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mp3',
  '.wav': 'audio/wav',
};

function isValidGeminiUrl(raw?: string): { ok: boolean; url: string; error?: string } {
  if (!raw || !raw.trim()) return { ok: true, url: GEMINI_WEB_URL };
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'gemini.google.com') {
      return { ok: false, url: '', error: 'url must start with https://gemini.google.com.' };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, url: '', error: `Invalid Gemini URL: "${raw}".` };
  }
}

export function getGeminiCapabilitySnapshot() {
  const apiKeyConfigured = Boolean(getSecret('gemini'));
  const deskMcpConnected = deskMcpManager.isConnected();
  const chrome = chromeSessionManager.getStatus();
  return {
    available: apiKeyConfigured || deskMcpConnected || chrome.connected,
    apiKeyConfigured,
    deskMcpConnected,
    chromeSessionConnected: chrome.connected,
    chromeProfileDir: chrome.userDataDir,
    awaitingHumanAuth: chromeAuthBarrier.listAwaiting().length > 0,
    webUrl: GEMINI_WEB_URL,
    detail: apiKeyConfigured
      ? 'Official Gemini API key configured (direct multimodal/document analysis ready).'
      : chrome.connected
        ? `Persistent NEXUS Chrome session connected (port ${chrome.port}); Gemini web session available via CDP.`
        : deskMcpConnected
          ? 'No API key configured; browser-assisted Gemini web mode ready via desk-mcp (verify Google login).'
          : 'No Gemini API key configured and Chrome/desk-mcp disconnected; configure a Gemini key or start NEXUS Chrome session.',
  };
}

export async function executeGeminiTool(
  toolName: string,
  args: Record<string, unknown>,
  opts: { approvedDirs: string[]; allowAllUserDirs?: boolean; taskId?: string; signal?: AbortSignal },
): Promise<ComputerToolResult> {
  const started = Date.now();
  const base = { toolName, source: 'local_fs' as const };
  try {
    killSwitch.assertAuthorized();
    if (opts.signal?.aborted) {
      return { ...base, ok: false, status: 'cancelled', text: 'Operation cancelled.', error: 'Aborted', verified: false, durationMs: Date.now() - started };
    }

    if (toolName === 'gemini_inspect_session') {
      const snap = getGeminiCapabilitySnapshot();
      return {
        ...base,
        ok: true,
        status: 'verified',
        text: snap.detail,
        raw: snap,
        verified: true,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === 'gemini_open_web') {
      const check = isValidGeminiUrl(typeof args.url === 'string' ? args.url : undefined);
      if (!check.ok) {
        return { ...base, ok: false, status: 'blocked', text: check.error!, error: check.error, verified: false, durationMs: Date.now() - started };
      }
      const preSnap = opts.taskId ? appLifecycleManager.snapshotBeforeLaunch(opts.taskId, check.url) : null;
      const { target, reused } = await chromeSessionManager.openOrFocusUrl(check.url, {
        taskId: opts.taskId,
        appKey: 'gemini',
        pinned: true,
      });
      if (opts.taskId && preSnap) appLifecycleManager.recordLaunchAfter(opts.taskId, preSnap, check.url, '');
      const barrier = await chromeAuthBarrier
        .inspectTarget(chromeSessionManager, target.id, { taskId: opts.taskId, expectedOrigin: check.url })
        .catch(() => ({ blocked: false as const, url: check.url }));
      if (barrier.blocked) {
        return {
          ...base,
          ok: true,
          status: 'executed',
          text: `[AWAITING_HUMAN_AUTH: ${barrier.kind}] Opened Google Gemini in persistent NEXUS Chrome (${target.id}). ${barrier.reason}`,
          raw: {
            url: check.url,
            targetId: target.id,
            reused,
            requiresUserLoginCheck: true,
            awaitingHumanAuth: true,
            barrier,
            deskMcpConnected: deskMcpManager.isConnected(),
          },
          verified: false,
          durationMs: Date.now() - started,
        };
      }
      return {
        ...base,
        ok: true,
        status: 'verified',
        text: `${reused ? 'Focused existing' : 'Opened'} Google Gemini tab (${target.id}) in persistent NEXUS Chrome.`,
        raw: { url: check.url, targetId: target.id, reused, requiresUserLoginCheck: false, awaitingHumanAuth: false, deskMcpConnected: deskMcpManager.isConnected() },
        verified: true,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === 'gemini_analyze_files') {
      const rawPaths = Array.isArray(args.filePaths) ? args.filePaths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0) : [];
      const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
      if (rawPaths.length === 0 || !prompt) {
        return { ...base, ok: false, status: 'error', text: 'filePaths and prompt are required.', error: 'Missing required arguments.', verified: false, durationMs: Date.now() - started };
      }
      const validated: Array<{ path: string; name: string; ext: string; sizeBytes: number }> = [];
      for (const rawPath of rawPaths) {
        const canonical = validateApprovedPath(rawPath, opts.approvedDirs, { allowAllUserDirs: opts.allowAllUserDirs });
        if (!existsSync(canonical)) {
          return { ...base, ok: false, status: 'error', text: `File not found: ${canonical}`, error: `Missing file: ${canonical}`, verified: false, durationMs: Date.now() - started };
        }
        const st = statSync(canonical);
        if (!st.isFile() || st.size === 0 || st.size > MAX_INLINE_FILE_BYTES) {
          return { ...base, ok: false, status: 'error', text: `Invalid file size for "${canonical}" (${st.size} bytes).`, error: 'File must be non-empty and <= 12 MB.', verified: false, durationMs: Date.now() - started };
        }
        validated.push({ path: canonical, name: path.basename(canonical), ext: path.extname(canonical).toLowerCase(), sizeBytes: st.size });
      }

      const apiKey = getSecret('gemini');
      if (!apiKey) {
        return {
          ...base,
          ok: false,
          status: 'blocked',
          text: 'No Gemini API key configured in NEXUS vault. Use gemini_open_web with an authenticated browser session, or add a Gemini API key in Settings.',
          raw: { requiresWebSession: true, files: validated, webUrl: GEMINI_WEB_URL },
          error: 'Gemini API key missing (requiresWebSession: true).',
          verified: false,
          durationMs: Date.now() - started,
        };
      }

      const modelId = typeof args.modelId === 'string' && args.modelId.trim() ? args.modelId.trim().replace(/^models\//, '') : DEFAULT_ACTIVE_GEMINI_MODEL;
      const parts: Array<Record<string, unknown>> = [{ text: prompt }];
      for (const file of validated) {
        if (TEXT_EXTS.has(file.ext)) {
          const text = readFileSync(file.path, 'utf8').slice(0, 120_000);
          parts.push({ text: `\n--- FILE: ${file.name} ---\n${text}` });
        } else {
          const mimeType = MIME_BY_EXT[file.ext];
          if (!mimeType) {
            return { ...base, ok: false, status: 'error', text: `Unsupported binary format for direct Gemini API analysis: "${file.ext}".`, error: `Unsupported format: ${file.ext}`, verified: false, durationMs: Date.now() - started };
          }
          const data = readFileSync(file.path).toString('base64');
          parts.push({ inlineData: { mimeType, data } });
        }
      }

      const res = await fetchWithRetry(`${GEMINI_API_BASE}/models/${encodeURIComponent(modelId)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ contents: [{ role: 'user', parts }] }),
        signal: opts.signal,
      }, { idempotent: true, maxRetries: 1, timeoutMs: 45_000, defaultBackoffMs: 600, module: 'gemini-service', provider: 'gemini' });
      if (!res.ok) {
        return { ...base, ok: false, status: 'error', text: `Gemini API returned HTTP ${res.status}.`, error: `HTTP ${res.status}`, verified: false, durationMs: Date.now() - started };
      }
      const json = await safeParseJsonResponse<{ candidates?: { content?: { parts?: { text?: string }[] } }[] }>(res, { module: 'gemini-service', provider: 'gemini' });
      const text = (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
      if (!text) {
        return { ...base, ok: false, status: 'error', text: 'Gemini API returned an empty response.', error: 'Empty Gemini response.', verified: false, durationMs: Date.now() - started };
      }
      return {
        ...base,
        ok: true,
        status: 'verified',
        text,
        raw: { modelId, files: validated, chars: text.length },
        verified: true,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === 'gemini_verify_report') {
      const canonical = validateApprovedPath(typeof args.outputPath === 'string' ? args.outputPath : '', opts.approvedDirs, { allowAllUserDirs: opts.allowAllUserDirs });
      if (!existsSync(canonical)) {
        return { ...base, ok: false, status: 'error', text: `Report file not found: ${canonical}`, error: 'Missing report file.', verified: false, durationMs: Date.now() - started };
      }
      const st = statSync(canonical);
      if (!st.isFile() || st.size === 0) {
        return { ...base, ok: false, status: 'error', text: `Report file is empty: ${canonical}`, error: 'Empty report file.', verified: false, durationMs: Date.now() - started };
      }
      const ext = path.extname(canonical).toLowerCase();
      const buf = readFileSync(canonical);
      let formatValid = true;
      let formatNote = 'non-empty file';
      if (ext === '.docx') {
        const isZip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
        const hasDocXml = buf.includes(Buffer.from('word/document.xml'));
        formatValid = isZip && hasDocXml;
        formatNote = formatValid ? 'valid OOXML DOCX' : 'invalid DOCX (missing ZIP/word/document.xml)';
      } else if (ext === '.pdf') {
        formatValid = buf.subarray(0, 5).toString('ascii') === '%PDF-';
        formatNote = formatValid ? 'valid PDF header' : 'invalid PDF header';
      } else if (TEXT_EXTS.has(ext)) {
        formatValid = buf.toString('utf8').trim().length > 0;
        formatNote = formatValid ? 'non-empty UTF-8 text' : 'blank text file';
      }
      return {
        ...base,
        ok: formatValid,
        status: formatValid ? 'verified' : 'error',
        text: formatValid ? `Verified Gemini report: ${canonical} (${st.size} bytes, ${formatNote}).` : `Report failed validation: ${formatNote}.`,
        raw: { outputPath: canonical, sizeBytes: st.size, formatValid, formatNote },
        error: formatValid ? undefined : formatNote,
        verified: formatValid,
        durationMs: Date.now() - started,
      };
    }

    return { ...base, ok: false, status: 'error', text: `Unknown Gemini tool: ${toolName}`, error: `Unknown tool: ${toolName}`, verified: false, durationMs: Date.now() - started };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ...base, ok: false, status: msg.includes('Emergency Stop') ? 'blocked' : 'error', text: msg, error: msg, verified: false, durationMs: Date.now() - started };
  }
}

export function buildGeminiDirective(task: string): string {
  return [
    '## COMPUTERIUS SPECIALIZATION: GEMINI',
    'Follow this verified workflow:',
    '1. Check readiness with `gemini_inspect_session` (API key vs authenticated browser mode).',
    '2. For direct file/document/image analysis when API key is configured, call `gemini_analyze_files`.',
    '3. If `requiresWebSession: true`, open Gemini via `gemini_open_web`; if sign-in/CAPTCHA appears, ask the user to log in manually.',
    '4. Never claim a file was uploaded or analyzed until confirmed by API output or visible UI state.',
    '5. When saving a report (e.g. DOCX/MD/PDF), write genuine formatted output (never raw text renamed to `.docx`) and verify with `gemini_verify_report`.',
    `Task: ${task}`,
  ].join('\n');
}
