import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { computerUseService } from '../computer-use/computerUseService.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { cdpBrowserAction } from '../nexus-live/cdpBrowserActions.ts';
import {
  offlineCloudUnavailable,
  offlineEmergencyStop,
  offlineError,
  offlineFact,
  offlineOk,
  type OfflineActionResult,
} from './offlineActionResult.ts';

function guardLocal(action: string, started: number): OfflineActionResult | null {
  if (getRuntimeConfig().isCloud) return offlineCloudUnavailable(action, performance.now() - started);
  try { killSwitch.assertAuthorized(); } catch { return offlineEmergencyStop(action, performance.now() - started); }
  return null;
}

export function readSystemClipboard(): string {
  if (getRuntimeConfig().isCloud || process.platform !== 'win32') return '';
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-Clipboard -Raw -ErrorAction SilentlyContinue'], { encoding: 'utf8', windowsHide: true, timeout: 4000 });
  return r.stdout ?? '';
}

export function writeSystemClipboard(text: string): boolean {
  if (getRuntimeConfig().isCloud || process.platform !== 'win32') return false;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Set-Clipboard -Value $env:NX_CLIP'], { env: { ...process.env, NX_CLIP: text }, windowsHide: true, timeout: 4000 });
  return r.status === 0;
}

function sendEditShortcut(keys: string): boolean {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ws = New-Object -ComObject WScript.Shell; $ws.SendKeys($env:NX_KEYS)`], { env: { ...process.env, NX_KEYS: keys }, windowsHide: true, timeout: 4000 });
  return r.status === 0;
}

export function transformClipboardText(
  op: 'clip_count' | 'clip_upper' | 'clip_lower' | 'clip_trim' | 'clip_strip_formatting' | 'clip_json_format',
  rawText: string,
): OfflineActionResult {
  const started = performance.now();
  const action = `clipboard:${op}`;
  if (op === 'clip_count') {
    const chars = rawText.length;
    const words = rawText.trim() ? rawText.trim().split(/\s+/).length : 0;
    return offlineFact(action, `Schowek: ${chars} znaków, ${words} słów.`, performance.now() - started, { chars, words });
  }
  if (op === 'clip_json_format') {
    try {
      const parsed = JSON.parse(rawText);
      const formatted = JSON.stringify(parsed, null, 2);
      return offlineOk(action, performance.now() - started, { data: { text: formatted } });
    } catch (err) {
      return offlineError(action, 'ACTION_FAILED', `błąd składni JSON: ${err instanceof Error ? err.message : String(err)}`, performance.now() - started, false);
    }
  }
  let transformed = rawText;
  if (op === 'clip_upper') transformed = rawText.toUpperCase();
  else if (op === 'clip_lower') transformed = rawText.toLowerCase();
  else if (op === 'clip_trim') transformed = rawText.replace(/\r?\n\s*/g, '\n').replace(/[ \t]{2,}/g, ' ').trim();
  else if (op === 'clip_strip_formatting') transformed = rawText.replace(/<[^>]+>/g, '').replace(/\u00a0/g, ' ').trim();
  return offlineOk(action, performance.now() - started, { data: { text: transformed } });
}

export async function matchClipboardOfflineCommand(rawText: string): Promise<OfflineActionResult | null> {
  const t = rawText.trim().replace(/[.!?]+$/g, '').trim();
  if (!t) return null;

  const editMap: Array<{ re: RegExp; keys: string; name: string }> = [
    { re: /^(?:skopiuj|kopiuj|copy)$/i, keys: '^c', name: 'copy' },
    { re: /^(?:wklej|paste)$/i, keys: '^v', name: 'paste' },
    { re: /^(?:wytnij|cut)$/i, keys: '^x', name: 'cut' },
    { re: /^(?:zaznacz\s+wszystko|select\s+all)$/i, keys: '^a', name: 'select_all' },
    { re: /^(?:cofnij\s+zmian[ęe]|cofnij\s+to|undo)$/i, keys: '^z', name: 'undo' },
    { re: /^(?:pon[óo]w|redo)$/i, keys: '^y', name: 'redo' },
    { re: /^(?:zapisz\s+(?:plik|dokument)|save)$/i, keys: '^s', name: 'save' },
  ];
  for (const em of editMap) {
    if (em.re.test(t)) {
      const started = performance.now();
      const blocked = guardLocal(`clipboard:${em.name}`, started);
      if (blocked) return blocked;
      return sendEditShortcut(em.keys) ? offlineOk(`clipboard:${em.name}`, performance.now() - started) : offlineError(`clipboard:${em.name}`, 'ACTION_FAILED', 'nie udało się wysłać skrótu edycji', performance.now() - started);
    }
  }

  if (/^(?:wyczy[śs][ćc]\s+schowek|opr[óo][żz]nij\s+schowek|clip\s+clear)$/i.test(t)) {
    const started = performance.now();
    const blocked = guardLocal('clipboard:clip_clear', started);
    if (blocked) return blocked;
    return writeSystemClipboard('') ? offlineOk('clipboard:clip_clear', performance.now() - started) : offlineError('clipboard:clip_clear', 'ACTION_FAILED', 'nie udało się wyczyścić schowka', performance.now() - started);
  }

  if (/^(?:ile\s+(?:znak[óo]w|s[łl][óo]w)\s+ma\s+schowek|policz\s+schowek|clip\s+count)$/i.test(t)) {
    const started = performance.now();
    const blocked = guardLocal('clipboard:clip_count', started);
    if (blocked) return blocked;
    return transformClipboardText('clip_count', readSystemClipboard());
  }

  const textOps: Array<{ re: RegExp; op: 'clip_upper' | 'clip_lower' | 'clip_trim' | 'clip_strip_formatting' | 'clip_json_format' }> = [
    { re: /^(?:schowek\s+)?(?:wielkimi\s+literami|du[żz]ymi\s+literami|uppercase)$/i, op: 'clip_upper' },
    { re: /^(?:schowek\s+)?(?:ma[łl]ymi\s+literami|lowercase)$/i, op: 'clip_lower' },
    { re: /^(?:przytnij\s+schowek|usu[ńn]\s+spacje\s+ze\s+schowka|clip\s+trim)$/i, op: 'clip_trim' },
    { re: /^(?:usu[ńn]\s+formatowanie(?:\s+ze\s+schowka)?|plain\s+text)$/i, op: 'clip_strip_formatting' },
    { re: /^(?:sformatuj\s+json(?:\s+ze\s+schowka)?|format\s+json)$/i, op: 'clip_json_format' },
  ];
  for (const to of textOps) {
    if (to.re.test(t)) {
      const started = performance.now();
      const blocked = guardLocal(`clipboard:${to.op}`, started);
      if (blocked) return blocked;
      const res = transformClipboardText(to.op, readSystemClipboard());
      if (!res.ok) return res;
      const nextText = (res.data as { text?: string } | undefined)?.text ?? '';
      return writeSystemClipboard(nextText) ? offlineOk(`clipboard:${to.op}`, performance.now() - started) : offlineError(`clipboard:${to.op}`, 'ACTION_FAILED', 'nie udało się zapisać do schowka', performance.now() - started);
    }
  }

  if (/^(?:otw[óo]rz\s+link\s+ze\s+schowka|clip\s+open\s+url)$/i.test(t)) {
    const started = performance.now();
    const blocked = guardLocal('clipboard:clip_open_url', started);
    if (blocked) return blocked;
    const url = readSystemClipboard().trim();
    if (!/^https?:\/\//i.test(url)) return offlineError('clipboard:clip_open_url', 'ACTION_FAILED', 'schowek nie zawiera poprawnego URL', performance.now() - started);
    const r = await cdpBrowserAction('browser_open_url', { url });
    return r.ok ? offlineOk('clipboard:clip_open_url', performance.now() - started) : offlineError('clipboard:clip_open_url', 'ACTION_FAILED', r.summary, performance.now() - started, true);
  }

  if (/^(?:zapisz\s+schowek\s+jako\s+plik(?:\s+na\s+pulpicie)?|clip\s+save)$/i.test(t)) {
    const started = performance.now();
    const blocked = guardLocal('clipboard:clip_save_to_file', started);
    if (blocked) return blocked;
    try {
      const content = readSystemClipboard();
      const settings = computerUseService.getSettings();
      const dateStr = new Date().toISOString().slice(0, 10);
      const filePath = validateApprovedPath(
        path.join(os.homedir(), 'Desktop', `Schowek_${dateStr}_${Date.now()}.md`),
        settings.approvedDirs,
        { allowAllUserDirs: settings.allowAllUserDirs },
      );
      writeFileSync(filePath, content, 'utf8');
      return offlineFact('clipboard:clip_save_to_file', `Zapisano: ${path.basename(filePath)}.`, performance.now() - started, { path: filePath });
    } catch (err) {
      return offlineError('clipboard:clip_save_to_file', 'UNAPPROVED_PATH', err instanceof Error ? err.message : String(err), performance.now() - started, false);
    }
  }

  return null;
}
