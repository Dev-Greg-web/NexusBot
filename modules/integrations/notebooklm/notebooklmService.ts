import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { appLifecycleManager } from '../../computer-use/appLifecycleManager.ts';
import { chromeAuthBarrier } from '../../browser/chromeAuthBarrier.ts';
import { chromeSessionManager } from '../../browser/chromeSessionManager.ts';
import type { ComputerToolResult } from '../../../shared/contracts/computerUseTypes.ts';
import { deskMcpManager } from '../../computer-use/deskMcpManager.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import { validateApprovedPath } from '../../computer-use/localFileService.ts';
import {
  NOTEBOOKLM_BASE_URL,
  NOTEBOOKLM_MAX_SOURCE_BYTES,
  NOTEBOOKLM_SUPPORTED_EXTENSIONS,
} from './notebooklmTools.ts';

function isValidNotebookLmUrl(raw?: string): { ok: boolean; url: string; error?: string } {
  if (!raw || !raw.trim()) return { ok: true, url: NOTEBOOKLM_BASE_URL };
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'notebooklm.google.com') {
      return { ok: false, url: '', error: 'notebookUrl must start with https://notebooklm.google.com.' };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, url: '', error: `Invalid notebookUrl: "${raw}".` };
  }
}

export function getNotebookLmCapabilitySnapshot() {
  const chrome = chromeSessionManager.getStatus();
  return {
    available: true,
    apiMode: 'browser_assisted' as const,
    deskMcpConnected: deskMcpManager.isConnected(),
    chromeSessionConnected: chrome.connected,
    chromeProfileDir: chrome.userDataDir,
    supportedExtensions: [...NOTEBOOKLM_SUPPORTED_EXTENSIONS],
    requiresUserLogin: true,
    detail: chrome.connected
      ? `Persistent NEXUS Chrome session connected (port ${chrome.port}). Ready to open NotebookLM without re-login if session is valid.`
      : deskMcpManager.isConnected()
        ? 'Browser-assisted workflow ready (desk-mcp connected). Persistent Chrome session will launch on demand.'
        : 'Source preparation and output verification ready; persistent Chrome session launches on demand for NotebookLM.',
  };
}

export async function executeNotebookLmTool(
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

    if (toolName === 'notebooklm_prepare_sources') {
      const rawPaths = Array.isArray(args.paths) ? args.paths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0) : [];
      if (rawPaths.length === 0) {
        return { ...base, ok: false, status: 'error', text: 'No source file paths provided.', error: 'paths must be a non-empty array of strings.', verified: false, durationMs: Date.now() - started };
      }
      const manifest: Array<{ path: string; name: string; ext: string; sizeBytes: number; supported: boolean; exists: boolean; reason?: string }> = [];
      for (const rawPath of rawPaths) {
        try {
          const canonical = validateApprovedPath(rawPath, opts.approvedDirs, { allowAllUserDirs: opts.allowAllUserDirs });
          const ext = path.extname(canonical).toLowerCase();
          if (!existsSync(canonical)) {
            manifest.push({ path: canonical, name: path.basename(canonical), ext, sizeBytes: 0, supported: false, exists: false, reason: 'File not found.' });
            continue;
          }
          const st = statSync(canonical);
          const supportedExt = (NOTEBOOKLM_SUPPORTED_EXTENSIONS as readonly string[]).includes(ext);
          const withinSize = st.isFile() && st.size > 0 && st.size <= NOTEBOOKLM_MAX_SOURCE_BYTES;
          const reason = !st.isFile() ? 'Not a regular file.' : !supportedExt ? `Unsupported extension "${ext || '(none)'}".` : st.size === 0 ? 'File is empty.' : st.size > NOTEBOOKLM_MAX_SOURCE_BYTES ? 'File exceeds 200 MB limit.' : undefined;
          manifest.push({ path: canonical, name: path.basename(canonical), ext, sizeBytes: st.size, supported: supportedExt && withinSize, exists: true, reason });
        } catch (err) {
          manifest.push({ path: rawPath, name: path.basename(rawPath), ext: path.extname(rawPath).toLowerCase(), sizeBytes: 0, supported: false, exists: false, reason: err instanceof Error ? err.message : String(err) });
        }
      }
      const validCount = manifest.filter((m) => m.exists && m.supported).length;
      const ok = validCount === manifest.length;
      return {
        ...base,
        ok,
        status: ok ? 'verified' : 'error',
        text: ok
          ? `Prepared ${validCount}/${manifest.length} verified NotebookLM source file(s).`
          : `Only ${validCount}/${manifest.length} source file(s) passed validation.`,
        raw: { sources: manifest, validCount, totalCount: manifest.length },
        error: ok ? undefined : manifest.filter((m) => m.reason).map((m) => `${m.name}: ${m.reason}`).join(' | '),
        verified: ok,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === 'notebooklm_open') {
      const check = isValidNotebookLmUrl(typeof args.notebookUrl === 'string' ? args.notebookUrl : undefined);
      if (!check.ok) {
        return { ...base, ok: false, status: 'blocked', text: check.error!, error: check.error, verified: false, durationMs: Date.now() - started };
      }
      const preSnap = opts.taskId ? appLifecycleManager.snapshotBeforeLaunch(opts.taskId, check.url) : null;
      const { target, reused } = await chromeSessionManager.openOrFocusUrl(check.url, {
        taskId: opts.taskId,
        appKey: 'notebooklm',
        pinned: true,
      });
      if (opts.taskId && preSnap) {
        appLifecycleManager.recordLaunchAfter(opts.taskId, preSnap, check.url, '');
      }
      const barrier = await chromeAuthBarrier
        .inspectTarget(chromeSessionManager, target.id, { taskId: opts.taskId, expectedOrigin: check.url })
        .catch(() => ({ blocked: false as const, url: check.url }));
      const title = typeof args.notebookTitle === 'string' && args.notebookTitle.trim() ? args.notebookTitle.trim() : null;
      if (barrier.blocked) {
        return {
          ...base,
          ok: true,
          status: 'executed',
          text: `[AWAITING_HUMAN_AUTH: ${barrier.kind}] Opened Google NotebookLM in persistent NEXUS Chrome (${target.id}). ${barrier.reason}`,
          raw: {
            url: check.url,
            targetId: target.id,
            reused,
            notebookTitle: title,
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
        text: `${reused ? 'Focused existing' : 'Opened'} Google NotebookLM tab (${target.id}) in persistent NEXUS Chrome${title ? ` for "${title}"` : ''}.`,
        raw: {
          url: check.url,
          targetId: target.id,
          reused,
          notebookTitle: title,
          requiresUserLoginCheck: false,
          awaitingHumanAuth: false,
          deskMcpConnected: deskMcpManager.isConnected(),
        },
        verified: true,
        durationMs: Date.now() - started,
      };
    }

    if (toolName === 'notebooklm_verify_output') {
      const rawPath = typeof args.outputPath === 'string' ? args.outputPath : '';
      const canonical = validateApprovedPath(rawPath, opts.approvedDirs, { allowAllUserDirs: opts.allowAllUserDirs });
      if (!existsSync(canonical)) {
        return { ...base, ok: false, status: 'error', text: `Output file not found: ${canonical}`, error: 'Output file does not exist.', verified: false, durationMs: Date.now() - started };
      }
      const st = statSync(canonical);
      const minBytes = typeof args.minBytes === 'number' && Number.isFinite(args.minBytes) && args.minBytes >= 0 ? args.minBytes : 32;
      if (!st.isFile() || st.size < minBytes) {
        return { ...base, ok: false, status: 'error', text: `Output file is too small (${st.size} bytes < ${minBytes}).`, error: 'File size below threshold.', verified: false, durationMs: Date.now() - started };
      }
      const keywords = Array.isArray(args.expectedKeywords) ? args.expectedKeywords.filter((k): k is string => typeof k === 'string' && k.trim().length > 0) : [];
      const ext = path.extname(canonical).toLowerCase();
      let missingKeywords: string[] = [];
      if (keywords.length > 0 && ['.md', '.txt', '.html', '.json', '.csv'].includes(ext)) {
        const content = readFileSync(canonical, 'utf8').toLowerCase();
        missingKeywords = keywords.filter((k) => !content.includes(k.toLowerCase()));
      }
      const ok = missingKeywords.length === 0;
      return {
        ...base,
        ok,
        status: ok ? 'verified' : 'error',
        text: ok
          ? `Verified NotebookLM output file: ${canonical} (${st.size} bytes).`
          : `Output file missing expected keyword(s): ${missingKeywords.join(', ')}.`,
        raw: { outputPath: canonical, sizeBytes: st.size, missingKeywords },
        error: ok ? undefined : `Missing keywords: ${missingKeywords.join(', ')}`,
        verified: ok,
        durationMs: Date.now() - started,
      };
    }

    return { ...base, ok: false, status: 'error', text: `Unknown NotebookLM tool: ${toolName}`, error: `Unknown tool: ${toolName}`, verified: false, durationMs: Date.now() - started };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ...base, ok: false, status: msg.includes('Emergency Stop') ? 'blocked' : 'error', text: msg, error: msg, verified: false, durationMs: Date.now() - started };
  }
}

export function buildNotebookLmDirective(task: string): string {
  return [
    '## COMPUTERIUS SPECIALIZATION: NOTEBOOKLM',
    'Follow this verified workflow (never fabricate import or completion):',
    '1. Locate and validate all source files with `notebooklm_prepare_sources`.',
    '2. Confirm every source file exists and has a supported format.',
    '3. Open NotebookLM with `notebooklm_open`.',
    '4. If a Google sign-in / CAPTCHA / access prompt appears, STOP and ask the user to sign in manually.',
    '5. Create or select the target notebook via browser/Desktop Control (when desk-mcp is connected).',
    '6. Upload sources and confirm the NotebookLM UI visibly lists every imported source.',
    '7. Analyze sources, synthesize summaries/study guides/notes, and only use Audio Overview if available on the account.',
    '8. Save the output document inside an approved directory via `fs_write_file`.',
    '9. Independently verify the saved artifact with `notebooklm_verify_output`.',
    `Task: ${task}`,
  ].join('\n');
}
