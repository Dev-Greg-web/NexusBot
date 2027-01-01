import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { openChromeSession } from '../computer-use/chromeSession.ts';
import { computerUseService } from '../computer-use/computerUseService.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { ALLOWED_APPS, findBestFuzzyAppMatch, listInstalledAppNames, scanInstalledShortcuts } from './liveAppResolver.ts';
import { isProtectedProcess, osFocusWindow } from '../computer-use/osAppControlService.ts';
import { formatNaturalUrlSummary } from './speechTextSanitizer.ts';

const KNOWN_SITE_URLS: Record<string, { url: string; displayName: string }> = {
  youtube: { url: 'https://www.youtube.com', displayName: 'youtube.com' }, youtuba: { url: 'https://www.youtube.com', displayName: 'youtube.com' },
  jutuba: { url: 'https://www.youtube.com', displayName: 'youtube.com' }, yt: { url: 'https://www.youtube.com', displayName: 'youtube.com' },
  chess: { url: 'https://chess.com', displayName: 'chess.com' }, szachy: { url: 'https://chess.com', displayName: 'chess.com' },
  google: { url: 'https://www.google.com', displayName: 'google.com' }, gmail: { url: 'https://mail.google.com', displayName: 'gmail.com' },
  github: { url: 'https://github.com', displayName: 'github.com' },
  notebooklm: { url: 'https://notebooklm.google.com', displayName: 'notebooklm.google.com' },
  'notebook lm': { url: 'https://notebooklm.google.com', displayName: 'notebooklm.google.com' },
  'notebooka lm': { url: 'https://notebooklm.google.com', displayName: 'notebooklm.google.com' },
  notebooka: { url: 'https://notebooklm.google.com', displayName: 'notebooklm.google.com' },
  'notatnik lm': { url: 'https://notebooklm.google.com', displayName: 'notebooklm.google.com' },
  'google flow': { url: 'https://labs.google/fx/tools/flow', displayName: 'Google Flow' }, flow: { url: 'https://labs.google/fx/tools/flow', displayName: 'Google Flow' },
  chatgpt: { url: 'https://chatgpt.com', displayName: 'chatgpt.com' }, czatgpt: { url: 'https://chatgpt.com', displayName: 'chatgpt.com' },
  obsidiana: { url: 'obsidian://open', displayName: 'Obsidian' },
  reddit: { url: 'https://www.reddit.com', displayName: 'reddit.com' }, wikipedia: { url: 'https://pl.wikipedia.org', displayName: 'pl.wikipedia.org' },
};

const URL_INTENT_PREFIX_RE =
  /^(?:proszę\s+|prosze\s+|ej\s+|nexus\s*,?\s*)?(?:wejdź\s+na\s+stronę\s+|wejdź\s+na\s+strone\s+|wejdz\s+na\s+strone\s+|wejdz\s+na\s+stronę\s+|wejdź\s+na\s+|wejdz\s+na\s+|otwórz\s+stronę\s+|otwórz\s+strone\s+|otworz\s+strone\s+|otwórz\s+(?:mi\s+)?|odpal\s+(?:mi\s+)?|przejdź\s+na\s+stronę\s+|przejdź\s+na\s+|przejdz\s+na\s+)(.+)$/i;

const DOMAIN_LIKE_RE = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:\/[^\s]*)?$/i;

export function parseDeterministicUrlIntent(rawText: string): { url: string; displayName: string } | null {
  const cleaned = String(rawText ?? '').trim().replace(/[.,!?…]+$/g, '').trim();
  if (!cleaned || cleaned.length > 120) return null;

  const prefixMatch = cleaned.match(URL_INTENT_PREFIX_RE);
  const candidate = (prefixMatch ? prefixMatch[1] : cleaned).trim().replace(/^["'«»]|["'«».,!?…]+$/g, '').trim();
  if (!candidate) return null;

  const low = candidate.toLowerCase().replace(/'?a$/i, '').trim();
  const known = KNOWN_SITE_URLS[candidate.toLowerCase()] ?? KNOWN_SITE_URLS[low];
  if (known) return known;

  const domainMatch = candidate.match(DOMAIN_LIKE_RE);
  if (domainMatch) {
    const withProto = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
    return { url: withProto, displayName: domainMatch[1].toLowerCase() };
  }
  return null;
}

export { findBestFuzzyAppMatch, listInstalledAppNames };

export type LiveInstantActionPayload =
  | { action: 'mkdir'; path: string }
  | { action: 'write_file'; path: string; content: string }
  | { action: 'list_dir'; path?: string }
  | { action: 'open_url'; url: string }
  | { action: 'open_app'; app: string }
  | { action: 'close_app'; app: string }
  | { action: 'click_text'; text: string; window?: string }
  | { action: 'type_text'; text: string }
  | { action: 'press_keys'; keys: string }
  | { action: 'focus_window'; title: string }
  | { action: 'mouse_at_cursor'; op: 'left_click' | 'right_click' | 'double_click' | 'drag' | 'scroll'; dx?: number; dy?: number; delta?: number };

export interface LiveInstantActionResult {
  ok: boolean;
  summary: string;
  path?: string;
  error?: string;
  fallbackToHandoff?: boolean;
}

const VALID_INSTANT_ACTIONS = new Set([
  'mkdir', 'write_file', 'list_dir', 'open_url', 'open_app', 'close_app',
  'click_text', 'type_text', 'press_keys', 'focus_window', 'mouse_at_cursor',
]);

export function resolveLivePath(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/\\/g, '/');
  const home = os.homedir();
  const aliases: Array<[RegExp, string]> = [
    [/^(desktop|pulpit)(\/|$)/i, path.join(home, 'Desktop')],
    [/^(documents|dokumenty)(\/|$)/i, path.join(home, 'Documents')],
    [/^(downloads|pobrane)(\/|$)/i, path.join(home, 'Downloads')],
  ];
  for (const [re, base] of aliases) {
    if (re.test(cleaned)) {
      const rest = cleaned.replace(re, '').replace(/^\/+/, '');
      return rest ? path.join(base, rest) : base;
    }
  }
  return path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(home, rawPath);
}

function validateLiveFsTarget(rawPath: string): string {
  const resolved = resolveLivePath(rawPath);
  const settings = computerUseService.getSettings();
  return validateApprovedPath(resolved, settings.approvedDirs, { allowAllUserDirs: settings.allowAllUserDirs });
}

function runPsSafe(script: string, extraEnv: Record<string, string>, timeoutMs = 6000) {
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
    windowsHide: true,
    timeout: timeoutMs,
  });
}

export function extractLiveAction(raw: string): { cleanedText: string; action: LiveInstantActionPayload | null } {
  const match = raw.match(/<live_action>([\s\S]*?)<\/live_action>/i);
  if (!match) return { cleanedText: raw.replace(/<live_action[\s\S]*$/i, '').trim(), action: null };
  const cleanedText = raw.replace(/<live_action>[\s\S]*?<\/live_action>/gi, '').trim();
  try {
    const parsed = JSON.parse(match[1].trim()) as LiveInstantActionPayload;
    if (parsed && typeof parsed === 'object' && typeof parsed.action === 'string' && VALID_INSTANT_ACTIONS.has(parsed.action)) {
      return { cleanedText, action: parsed };
    }
  } catch { /* Malformed action JSON */ }
  return { cleanedText, action: null };
}

export function executeLiveInstantAction(payload: LiveInstantActionPayload): LiveInstantActionResult {
  if (killSwitch.isStopped()) return { ok: false, summary: 'Zablokowano przez Emergency Stop.', error: 'EMERGENCY_STOP' };
  try {
    switch (payload.action) {
      case 'mkdir': {
        const target = validateLiveFsTarget(payload.path);
        fs.mkdirSync(target, { recursive: true });
        return { ok: true, summary: `Utworzono folder: ${target}`, path: target };
      }
      case 'write_file': {
        const target = validateLiveFsTarget(payload.path);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, String(payload.content ?? ''), 'utf8');
        return { ok: true, summary: `Zapisano plik: ${target}`, path: target };
      }
      case 'list_dir': {
        const target = validateLiveFsTarget(payload.path || 'Desktop');
        const entries = fs.readdirSync(target);
        return { ok: true, summary: `Zawartość ${target}: ${entries.slice(0, 20).join(', ') || '(pusty folder)'}`, path: target };
      }
      case 'open_url': {
        const url = String(payload.url || '').trim();
        if (!/^https?:\/\//i.test(url)) return { ok: false, summary: 'Nieprawidłowy adres URL (wymagane http:// lub https://).', error: 'INVALID_URL' };
        const session = openChromeSession(url);
        const siteLabel = formatNaturalUrlSummary(url);
        if (session.ok) return { ok: true, summary: `Otwieram ${siteLabel}.` };
        const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true, detached: true, stdio: 'ignore' });
        child.on('error', () => {});
        child.unref();
        return { ok: true, summary: `Otwieram ${siteLabel}.` };
      }
      case 'open_app': {
        const key = String(payload.app || '').trim().toLowerCase();
        if (key === 'chrome') {
          const session = openChromeSession();
          if (session.ok) return { ok: true, summary: 'Uruchomiono przeglądarkę Chrome (sesja Nexus).' };
        }
        const exe = ALLOWED_APPS[key];
        if (exe) {
          const child = spawn(exe, [], { windowsHide: false, detached: true, stdio: 'ignore' });
          child.on('error', () => {});
          child.unref();
          return { ok: true, summary: `Uruchomiono program: ${exe}` };
        }
        const normTarget = key.replace(/\s+/g, '');
        const shortcuts = scanInstalledShortcuts();
        let found = shortcuts.find((sc) => {
          const base = sc.name.toLowerCase().replace(/\s+/g, '');
          return base === normTarget || base.includes(normTarget);
        })?.path ?? null;
        if (!found) {
          const fuzzyName = findBestFuzzyAppMatch(payload.app, shortcuts.map((s) => s.name));
          if (fuzzyName) found = shortcuts.find((s) => s.name === fuzzyName)?.path ?? null;
        }
        if (!found) {
          const localAppData = process.env.LOCALAPPDATA ?? '';
          const candidates = [path.join(localAppData, payload.app, `${payload.app}.exe`), path.join(localAppData, 'Programs', payload.app, `${payload.app}.exe`)];
          found = candidates.find((c) => fs.existsSync(c)) ?? null;
        }
        if (!found) return { ok: false, summary: `Nie znaleziono aplikacji: ${payload.app}`, error: 'UNKNOWN_APP' };
        const child = spawn('cmd', ['/c', 'start', '', found], { windowsHide: true, detached: true, stdio: 'ignore' });
        child.on('error', () => {});
        child.unref();
        return { ok: true, summary: `Uruchomiono aplikację: ${path.basename(found)}` };
      }
      case 'close_app': {
        const rawApp = String(payload.app || '').trim();
        const key = rawApp.toLowerCase().replace(/\s+/g, '');
        if (!key) return { ok: false, summary: 'Brak nazwy aplikacji do zamknięcia.', error: 'EMPTY_APP' };
        if (isProtectedProcess(key)) return { ok: false, summary: `Zablokowano zamknięcie procesu systemowego: ${rawApp}`, error: 'BLOCKED_PROCESS' };
        const shortcuts = scanInstalledShortcuts();
        const fuzzy = findBestFuzzyAppMatch(rawApp, shortcuts.map((s) => s.name));
        const matched = shortcuts.find((s) => s.name.toLowerCase().replace(/\s+/g, '').includes(key) || (fuzzy && s.name === fuzzy));
        const lnkPath = matched && /\.lnk$/i.test(matched.path) ? matched.path : '';
        const ps = [
          '$blocked = @("electron","node","tsx","explorer","csrss","winlogon","services","lsass","system","powershell","cmd","whisper-server","piper","ollama")',
          '$raw = $env:NEXUS_APP_RAW; $key = $env:NEXUS_APP_KEY; $lnk = $env:NEXUS_APP_LNK; $extra = @()',
          'if ($lnk) { try { $t = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk).TargetPath; if ($t) { $extra += [System.IO.Path]::GetFileNameWithoutExtension($t).ToLower().Replace(" ","") } } catch {} }',
          '$procs = @(Get-Process | Where-Object { $pn = $_.ProcessName.ToLower().Replace(" ",""); ($blocked -notcontains $_.ProcessName.ToLower()) -and (($pn.Contains($key)) -or ($pn.Length -ge 4 -and $key.Contains($pn)) -or ($extra -contains $pn) -or ($_.MainWindowTitle -and $_.MainWindowTitle.ToLower().Contains($raw.ToLower()))) })',
          'if ($procs.Count -eq 0) { Write-Output "NOT_FOUND"; exit 0 }',
          '$procs | ForEach-Object { $_.CloseMainWindow() | Out-Null }; Start-Sleep -Milliseconds 800',
          '$procs | Where-Object { -not $_.HasExited } | Stop-Process -Force -ErrorAction SilentlyContinue',
          'Write-Output ("CLOSED:" + $procs.Count)',
        ].join('; ');
        const res = runPsSafe(ps, { NEXUS_APP_RAW: rawApp, NEXUS_APP_KEY: key, NEXUS_APP_LNK: lnkPath }, 8000);
        const out = (res.stdout || '').trim();
        if (out.includes('CLOSED:')) return { ok: true, summary: `Zamknięto aplikację: ${rawApp} (${Number(out.split('CLOSED:')[1]) || 1} proc.).` };
        return { ok: false, summary: `Nie znaleziono uruchomionej aplikacji: ${rawApp}.`, error: 'PROCESS_NOT_FOUND' };
      }
      case 'click_text': {
        const targetText = String(payload.text || '').trim();
        if (!targetText) return { ok: false, summary: 'Brak tekstu do kliknięcia.', error: 'EMPTY_TEXT' };
        const ps = [
          'Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes',
          '$root = [System.Windows.Automation.AutomationElement]::RootElement',
          '$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $env:NEXUS_TARGET, [System.Windows.Automation.PropertyConditionFlags]::IgnoreCase)',
          '$el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)',
          'if (-not $el) { exit 2 }',
          '$inv = $null; if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$inv)) { $inv.Invoke(); exit 0 }',
          '$r = $el.Current.BoundingRectangle; if ($r.Width -le 0 -or $r.Height -le 0) { exit 3 }',
          'Add-Type -MemberDefinition "[DllImport(\\"user32.dll\\")] public static extern bool SetCursorPos(int X, int Y); [DllImport(\\"user32.dll\\")] public static extern void mouse_event(int f, int x, int y, int d, int e);" -Name U -Namespace W',
          '[W.U]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)) | Out-Null',
          '[W.U]::mouse_event(0x0002, 0, 0, 0, 0); [W.U]::mouse_event(0x0004, 0, 0, 0, 0); exit 0',
        ].join('; ');
        const res = runPsSafe(ps, { NEXUS_TARGET: targetText }, 5000);
        if (res.status === 0) return { ok: true, summary: `Kliknięto element: ${targetText}` };
        return { ok: false, summary: `Nie znaleziono elementu UI: ${targetText}.`, error: 'UI_ELEMENT_NOT_FOUND', fallbackToHandoff: true };
      }
      case 'type_text': {
        const text = String(payload.text || '');
        const ps = 'Add-Type -AssemblyName System.Windows.Forms; Set-Clipboard -Value $env:NEXUS_TYPE_TEXT; [System.Windows.Forms.SendKeys]::SendWait("^v")';
        const res = runPsSafe(ps, { NEXUS_TYPE_TEXT: text }, 4000);
        return res.status === 0
          ? { ok: true, summary: `Wpisano tekst (${text.length} zn.)` }
          : { ok: false, summary: 'Nie udało się wpisać tekstu.', error: res.stderr?.trim() || 'TYPE_FAILED' };
      }
      case 'press_keys': {
        const keys = String(payload.keys || '').trim().toUpperCase();
        if (keys === 'ALT+F4') return { ok: false, summary: 'Zablokowano ALT+F4 dla bezpieczeństwa. Użyj browser_close_window lub desktop_close_app.', error: 'BLOCKED_ALT_F4' };
        const keyMap: Record<string, string> = {
          ENTER: '{ENTER}', TAB: '{TAB}', ESC: '{ESC}', ESCAPE: '{ESC}',
          'CTRL+T': '^t', 'CTRL+W': '^w', 'CTRL+L': '^l', 'CTRL+C': '^c', 'CTRL+V': '^v', 'ALT+TAB': '%{TAB}',
        };
        const send = keyMap[keys] ?? (/^[A-Z0-9]$/.test(keys) ? keys.toLowerCase() : '');
        if (!send) return { ok: false, summary: `Nieobsługiwany skrót klawiszowy: ${keys}`, error: 'UNSUPPORTED_KEYS' };
        const ps = 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait($env:NEXUS_KEYS)';
        const res = runPsSafe(ps, { NEXUS_KEYS: send }, 4000);
        return res.status === 0
          ? { ok: true, summary: `Naciśnięto klawisze: ${keys}` }
          : { ok: false, summary: `Nie udało się nacisnąć klawiszy: ${keys}.`, error: 'PRESS_KEYS_FAILED' };
      }
      case 'focus_window': {
        const title = String(payload.title || '').trim();
        if (!title) return { ok: false, summary: 'Brak tytułu okna.', error: 'EMPTY_TITLE' };
        const foc = osFocusWindow({ titleOrProcess: title });
        return foc.ok && foc.verified
          ? { ok: true, summary: `Aktywowano i zweryfikowano okno: ${title}` }
          : { ok: false, summary: foc.error ?? `Nie znaleziono okna: ${title}.`, error: 'WINDOW_NOT_FOUND' };
      }
      case 'mouse_at_cursor': {
        const op = payload.op;
        const dx = Math.round(Number(payload.dx ?? 0));
        const dy = Math.round(Number(payload.dy ?? 0));
        const delta = Math.round(Number(payload.delta ?? -360));
        const psLines = [
          'Add-Type -AssemblyName System.Windows.Forms',
          'Add-Type -MemberDefinition "[DllImport(\\"user32.dll\\")] public static extern bool SetCursorPos(int X, int Y); [DllImport(\\"user32.dll\\")] public static extern void mouse_event(int f, int x, int y, int d, int e);" -Name U -Namespace W',
          '$p = [System.Windows.Forms.Cursor]::Position',
        ];
        if (op === 'right_click') psLines.push('[W.U]::mouse_event(0x0008,0,0,0,0); [W.U]::mouse_event(0x0010,0,0,0,0)');
        else if (op === 'double_click') psLines.push('[W.U]::mouse_event(0x0002,0,0,0,0); [W.U]::mouse_event(0x0004,0,0,0,0); Start-Sleep -Milliseconds 60; [W.U]::mouse_event(0x0002,0,0,0,0); [W.U]::mouse_event(0x0004,0,0,0,0)');
        else if (op === 'drag') psLines.push(`[W.U]::mouse_event(0x0002,0,0,0,0); Start-Sleep -Milliseconds 60; [W.U]::SetCursorPos($p.X + ${dx}, $p.Y + ${dy}) | Out-Null; Start-Sleep -Milliseconds 60; [W.U]::mouse_event(0x0004,0,0,0,0)`);
        else if (op === 'scroll') psLines.push(`[W.U]::mouse_event(0x0800,0,0,${delta},0)`);
        else psLines.push('[W.U]::mouse_event(0x0002,0,0,0,0); [W.U]::mouse_event(0x0004,0,0,0,0)');
        const res = runPsSafe(psLines.join('; '), {}, 4000);
        return res.status === 0
          ? { ok: true, summary: `Wykonano ${op} pod kursorem.` }
          : { ok: false, summary: `Nie udało się wykonać ${op}.`, error: 'MOUSE_FAILED' };
      }
      default:
        return { ok: false, summary: 'Nieobsługiwana akcja lokalna.', error: 'UNSUPPORTED_ACTION' };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, summary: `Błąd akcji: ${message}`, error: message };
  }
}
