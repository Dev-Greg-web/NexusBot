import { normalizeAppKey } from './appCatalogScanner.ts';
import {
  offlineCloudUnavailable,
  offlineError,
  offlineOk,
  type OfflineActionResult,
} from './offlineActionResult.ts';
import { findInstalledApp, launchAppFast } from './startupAppIndex.ts';
import {
  executeAppUtilityAction,
  executeBrightnessAction,
  executeMediaKeyAction,
  executeMicAction,
  executeOpenSettingsAction,
  executePowerAction,
  executeScreenshotAction,
  executeSystemStatusFact,
  executeThemeModeAction,
  executeVolumeAction,
  type SettingsPageKey,
} from './systemMediaActions.ts';
import {
  executeVirtualDesktopAction,
  executeWindowLayoutAction,
  splitWindowPair,
  type VirtualDesktopOp,
  type WindowLayoutOp,
} from './windowLayoutActions.ts';
import { closeWindowGracefullyFast } from './windowsDirectControl.ts';

const INFLECTION_ALIASES: Record<string, string> = {
  obsidiana: 'obsidian',
  obsidianem: 'obsidian',
  discorda: 'discord',
  discordem: 'discord',
  przegladarka: 'chrome',
  przegladarke: 'chrome',
  'google chrome': 'chrome',
  chromem: 'chrome',
  notatnik: 'notepad',
  notatnika: 'notepad',
  notatnikiem: 'notepad',
  kalkulator: 'calc',
  kalkulatora: 'calc',
  davinciego: 'davinci resolve',
  davinci: 'davinci resolve',
  resolve: 'davinci resolve',
  'vs code': 'code',
  'visual studio code': 'code',
  vscode: 'code',
  vsc: 'code',
  spotifaja: 'spotify',
  spotifya: 'spotify',
  terminala: 'windows terminal',
};

const SETTINGS_MATCHERS: Array<{ page: SettingsPageKey | 'task_manager'; re: RegExp }> = [
  { page: 'task_manager', re: /^(?:otw[óo]rz|uruchom|poka[żz])\s+mened[żz]er\s+zada[ńn]$/i },
  { page: 'wifi', re: /^(?:otw[óo]rz|poka[żz])\s+ustawienia\s+wi-?fi$/i },
  { page: 'bluetooth', re: /^(?:otw[óo]rz|poka[żz])\s+ustawienia\s+bluetooth$/i },
  { page: 'display', re: /^(?:otw[óo]rz|poka[żz])\s+ustawienia\s+(?:ekranu|wy[śs]wietlacza|display)$/i },
  { page: 'sound', re: /^(?:otw[óo]rz|poka[żz])\s+ustawienia\s+(?:d[źz]wi[ęe]ku|audio|sound)$/i },
  { page: 'apps', re: /^(?:otw[óo]rz|poka[żz])\s+ustawienia\s+(?:aplikacji|apps)$/i },
  { page: 'updates', re: /^(?:otw[óo]rz|poka[żz])\s+ustawienia\s+(?:aktualizacji|update|updates)$/i },
  { page: 'startup', re: /^(?:otw[óo]rz|poka[żz])\s+ustawienia\s+(?:autostartu|startup)$/i },
  { page: 'battery', re: /^(?:otw[óo]rz|poka[żz])\s+ustawienia\s+(?:baterii|battery)$/i },
  { page: 'storage', re: /^(?:otw[óo]rz|poka[żz])\s+ustawienia\s+(?:pami[ęe]ci|dysku|storage)$/i },
  { page: 'privacy', re: /^(?:otw[óo]rz|poka[żz])\s+ustawienia\s+(?:prywatno[śs]ci|privacy)$/i },
];

export function stripPolishAppInflection(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^(?:aplikacj[ęea]|program|okno|okienko)\s+/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();
  const norm = normalizeAppKey(cleaned);
  if (INFLECTION_ALIASES[norm]) return INFLECTION_ALIASES[norm];
  // Check custom catalog aliases first
  const hit = findInstalledApp(cleaned);
  if (hit) return hit.name;
  // Generic masculine genitive/accusative "-a" strip for known app names (e.g. "Slacka" -> "Slack")
  if (norm.length >= 5 && norm.endsWith('a')) {
    const stem = norm.slice(0, -1);
    const stemHit = findInstalledApp(stem);
    if (stemHit) return stemHit.name;
  }
  return cleaned;
}

export async function restartAppGracefully(target: string): Promise<OfflineActionResult> {
  const started = performance.now();
  const action = `app:restart:${target}`;
  const closeRes = closeWindowGracefullyFast(target);
  if (!closeRes.ok && closeRes.errorCode === 'PROTECTED_PROCESS') {
    return offlineError(action, 'PROTECTED_PROCESS', closeRes.summary, performance.now() - started, false);
  }
  if (!closeRes.ok && closeRes.errorCode === 'CLOUD_UNAVAILABLE') {
    return offlineCloudUnavailable(action, performance.now() - started);
  }
  if (closeRes.ok) {
    await new Promise((r) => setTimeout(r, 2500));
  }
  const openRes = launchAppFast(target);
  if (!openRes.ok) {
    return offlineError(action, openRes.error ?? 'ACTION_FAILED', openRes.summary, performance.now() - started, false);
  }
  return offlineOk(action, performance.now() - started);
}

const DESKTOP_PATTERNS: Array<{ op: VirtualDesktopOp; re: RegExp }> = [
  { op: 'desktop_new', re: /^(?:nowy\s+pulpit|utw[óo]rz\s+(?:nowy\s+)?pulpit|new\s+desktop)$/i },
  { op: 'desktop_next', re: /^(?:nast[ęe]pny\s+pulpit|pulpit\s+w\s+prawo|next\s+desktop)$/i },
  { op: 'desktop_prev', re: /^(?:poprzedni\s+pulpit|pulpit\s+w\s+lewo|prev(?:ious)?\s+desktop)$/i },
  { op: 'desktop_close', re: /^(?:zamknij\s+pulpit|usu[ńn]\s+pulpit|close\s+desktop)$/i },
  { op: 'desktop_task_view', re: /^(?:widok\s+zada[ńn]|poka[żz]\s+pulpity|task\s+view)$/i },
];

const WINDOW_TARGET_PATTERNS: Array<{ op: WindowLayoutOp; re: RegExp }> = [
  { op: 'maximize', re: /^(?:zmaksymalizuj|maksymalizuj|powi[ęe]ksz|maximize)\s+(.+)$/i },
  { op: 'restore', re: /^(?:przywr[óo][ćc]|odminimalizuj|restore)\s+(.+)$/i },
  { op: 'pin_top', re: /^(?:przypnij\s+na\s+wierzchu|always\s+on\s+top|pin\s+top)\s+(.+)$/i },
  { op: 'unpin_top', re: /^(?:odepnij\s+z\s+wierzchu|unpin\s+top)\s+(.+)$/i },
  { op: 'center', re: /^(?:wy[śs]rodkuj|center)\s+(.+)$/i },
  { op: 'move_monitor', re: /^(?:przenie[śs]\s+na\s+(?:drugi\s+)?monitor|move\s+monitor)\s+(.+)$/i },
  { op: 'snap_left', re: /^(?:przypnij|przesu[ńn]|podziel|snap)\s+(.+?)\s+(?:w|na)\s+lew[oą](?:\s+po[łl]ow[ęe])?$/i },
  { op: 'snap_right', re: /^(?:przypnij|przesu[ńn]|podziel|snap)\s+(.+?)\s+(?:w|na)\s+praw[oą](?:\s+po[łl]ow[ęe])?$/i },
  { op: 'snap_top', re: /^(?:przypnij|przesu[ńn])\s+(.+?)\s+(?:na|u)\s+g[óo]r[ęey]$/i },
  { op: 'snap_bottom', re: /^(?:przypnij|przesu[ńn])\s+(.+?)\s+(?:na|u)\s+d[óo][łl]$/i },
];

export function matchExtendedOfflineCommand(rawText: string): OfflineActionResult | null {
  const text = rawText.trim().replace(/[.!?]+$/g, '').trim();
  if (!text) return null;

  // split_pair: "Ułóż Chrome i Obsidian obok siebie" / "50 na 50" / "na pół" / "po połowie" / "obok"
  const splitMatch =
    /^(?:u[łl][óo][żz]|ustaw|podziel)\s+(.+?)\s+(?:i|oraz)\s+(.+?)\s+(?:obok\s+siebie|50\s*(?:na|\/)\s*50|na\s+p[óo][łl]|po\s+po[łl]owie|obok)$/i.exec(text)
    ?? /^(?:podziel\s+ekran\s+(?:na|mi[ęe]dzy)|u[łl][óo][żz]\s+(?:obok\s+siebie|50\s*(?:na|\/)\s*50|na\s+p[óo][łl]|po\s+po[łl]owie|obok)|ustaw\s+(?:obok\s+siebie|50\s*(?:na|\/)\s*50|na\s+p[óo][łl]|po\s+po[łl]owie|obok))\s+(.+?)\s+(?:i|oraz)\s+(.+)$/i.exec(text);
  if (splitMatch) {
    const left = stripPolishAppInflection(splitMatch[1]);
    const right = stripPolishAppInflection(splitMatch[2]);
    return splitWindowPair(left, right);
  }

  // Global window layout commands (no target)
  if (/^(?:poka[żz]\s+pulpit|schowaj\s+wszystko|show\s+desktop)$/i.test(text)) return executeWindowLayoutAction('show_desktop');
  if (/^(?:zminimalizuj\s+(?:inne|pozosta[łl]e)(?:\s+okna)?|minimize\s+others)$/i.test(text)) return executeWindowLayoutAction('minimize_others');
  if (/^(?:prze[łl][ąa]cz\s+(?:na\s+)?ostatni[ea](?:\s+okno)?|alt\s*tab|switch\s+last)$/i.test(text)) return executeWindowLayoutAction('switch_last');
  if (/^(?:poka[żz]\s+okna|lista\s+okien|jakie\s+okna\s+s[ąa]\s+otwarte|list\s+windows)$/i.test(text)) return executeWindowLayoutAction('list_windows');
  if (/^(?:wy[śs]rodkuj(?:\s+okno)?|center\s+window)$/i.test(text)) return executeWindowLayoutAction('center');
  if (/^(?:przypnij\s+na\s+wierzchu(?:\s+okno)?|pin\s+top)$/i.test(text)) return executeWindowLayoutAction('pin_top');
  if (/^(?:odepnij\s+z\s+wierzchu(?:\s+okno)?|unpin\s+top)$/i.test(text)) return executeWindowLayoutAction('unpin_top');
  if (/^(?:przenie[śs]\s+na\s+(?:drugi\s+)?monitor|move\s+monitor)$/i.test(text)) return executeWindowLayoutAction('move_monitor');

  // Quadrant snapping
  if (/^(?:przypnij\s+)?(?:w\s+)?lew[ya]\s+g[óo]r[nya]$/i.test(text)) return executeWindowLayoutAction('quad_tl');
  if (/^(?:przypnij\s+)?(?:w\s+)?praw[ya]\s+g[óo]r[nya]$/i.test(text)) return executeWindowLayoutAction('quad_tr');
  if (/^(?:przypnij\s+)?(?:w\s+)?lew[ya]\s+doln[ya]$/i.test(text)) return executeWindowLayoutAction('quad_bl');
  if (/^(?:przypnij\s+)?(?:w\s+)?praw[ya]\s+doln[ya]$/i.test(text)) return executeWindowLayoutAction('quad_br');

  // Virtual desktops (Cat 3)
  for (const dp of DESKTOP_PATTERNS) {
    if (dp.re.test(text)) return executeVirtualDesktopAction(dp.op);
  }

  // Confirmation-gated dangerous actions (Cat 1 & Cat 4)
  const forceCloseMatch = /^(?:wymu[śs]\s+zamkni[ęe]cie|zabij\s+proces|force\s+close)\s+(.+)$/i.exec(text);
  if (forceCloseMatch) return executeAppUtilityAction('force_close', stripPolishAppInflection(forceCloseMatch[1]));
  const adminMatch = /^(?:otw[óo]rz|uruchom)\s+(.+?)\s+jako\s+admin(?:istrator)?$/i.exec(text);
  if (adminMatch) return executeAppUtilityAction('open_admin', stripPolishAppInflection(adminMatch[1]));
  if (/^(?:opr[óo][żz]nij\s+kosz|empty\s+recycle\s+bin)$/i.test(text)) return executePowerAction('empty_recycle_bin');
  if (/^(?:zrestartuj\s+(?:komputer|pc)|restart\s+pc)$/i.test(text)) return executePowerAction('restart_pc');
  if (/^(?:wy[łl][ąa]cz\s+(?:komputer|pc)|zamknij\s+system|shutdown\s+pc)$/i.test(text)) return executePowerAction('shutdown_pc');

  // Safe power commands
  if (/^(?:zablokuj\s+(?:komputer|ekran|pc)|lock\s+pc)$/i.test(text)) return executePowerAction('lock_pc');
  if (/^(?:u[śs]pij\s+(?:komputer|pc)|sleep\s+pc)$/i.test(text)) return executePowerAction('sleep_pc');

  // App utility commands (Cat 1)
  const runningMatch = /^(?:czy\s+dzia[łl]a|czy\s+jest\s+otwart[yae])\s+(.+)$/i.exec(text);
  if (runningMatch) return executeAppUtilityAction('check_running', stripPolishAppInflection(runningMatch[1]));
  const locMatch = /^(?:otw[óo]rz\s+lokalizacj[ęe]|poka[żz]\s+w\s+folderze)\s+(.+)$/i.exec(text);
  if (locMatch) return executeAppUtilityAction('open_location', stripPolishAppInflection(locMatch[1]));
  const copyPathMatch = /^(?:skopiuj\s+[śs]cie[żz]k[ęe])\s+(.+)$/i.exec(text);
  if (copyPathMatch) return executeAppUtilityAction('copy_path', stripPolishAppInflection(copyPathMatch[1]));

  // Targeted window layout (e.g. "zmaksymalizuj Discorda")
  for (const wp of WINDOW_TARGET_PATTERNS) {
    const m = wp.re.exec(text);
    if (m?.[1]) {
      const cleaned = m[1].trim();
      if (/^(?:to\s+)?okno$/i.test(cleaned)) return executeWindowLayoutAction(wp.op);
      return executeWindowLayoutAction(wp.op, stripPolishAppInflection(cleaned));
    }
  }

  // Settings pages (Cat 4)
  for (const sm of SETTINGS_MATCHERS) {
    if (sm.re.test(text)) return executeOpenSettingsAction(sm.page);
  }

  // Theme / brightness / mic / screenshot
  if (/^(?:w[łl][ąa]cz\s+)?(?:tryb\s+ciemny|dark\s+mode)$/i.test(text)) return executeThemeModeAction('dark_mode');
  if (/^(?:w[łl][ąa]cz\s+)?(?:tryb\s+jasny|light\s+mode)$/i.test(text)) return executeThemeModeAction('light_mode');
  const brightMatch = /^(?:ustaw\s+)?jasno[śs][ćc]\s+(?:na\s+)?(\d{1,3})\s*%?$/i.exec(text);
  if (brightMatch) return executeBrightnessAction(Number(brightMatch[1]));
  if (/^(?:wycisz\s+mikrofon|mic\s+mute)$/i.test(text)) return executeMicAction('mic_mute');
  if (/^(?:odcisz\s+mikrofon|w[łl][ąa]cz\s+mikrofon|mic\s+unmute)$/i.test(text)) return executeMicAction('mic_unmute');
  if (/^(?:zrzut\s+ekranu\s+do\s+schowka|screenshot\s+clipboard)$/i.test(text)) return executeScreenshotAction('screenshot_clipboard');
  if (/^(?:zr[óo]b\s+zrzut\s+ekranu|zrzut\s+ekranu|screenshot)$/i.test(text)) return executeScreenshotAction('screenshot_save');
  if (/^(?:wycinek|narz[ęe]dzie\s+wycinanie|snipping\s+tool)$/i.test(text)) return executeScreenshotAction('snipping_tool');

  // Volume (Cat 4)
  const volSet = /^(?:ustaw\s+)?g[łl]o[śs]no[śs][ćc]\s+(?:na\s+)?(\d{1,3})\s*%?$/i.exec(text);
  if (volSet) return executeVolumeAction('set', Number(volSet[1]));
  if (/^(?:zr[óo]b\s+)?g[łl]o[śs]niej|podg[łl]o[śs]nij(?:\s+komputer)?$/i.test(text)) return executeVolumeAction('up');
  if (/^(?:zr[óo]b\s+)?ciszej|[śs]cisz(?:\s+komputer)?$/i.test(text)) return executeVolumeAction('down');
  if (/^(?:wycisz|odcisz)\s+(?:komputer|d[źz]wi[ęe]k|system)$/i.test(text)) return executeVolumeAction('mute');

  // Media keys (Cat 7)
  if (/^(?:media\s+play|play\s*pause|wzn[óo]w\s+muzyk[ęe]|pauza\s+muzyki)$/i.test(text)) return executeMediaKeyAction('play_pause');
  if (/^(?:nast[ęe]pny\s+utw[óo]r|nast[ęe]pna\s+piosenka|next\s+track|skip)$/i.test(text)) return executeMediaKeyAction('next');
  if (/^(?:poprzedni\s+utw[óo]r|poprzednia\s+piosenka|prev(?:ious)?\s+track)$/i.test(text)) return executeMediaKeyAction('prev');
  if (/^(?:zatrzymaj\s+muzyk[ęe]|stop\s+media)$/i.test(text)) return executeMediaKeyAction('stop');

  // Status facts (Cat 4)
  if (/^(?:ile\s+(?:mam\s+)?baterii|stan\s+baterii|poziom\s+baterii|sprawd[źz]\s+bateri[ęe]|bateria)$/i.test(text)) return executeSystemStatusFact('battery');
  if (/^(?:ile\s+(?:mam\s+)?ram|zu[żz]ycie\s+ram|sprawd[źz]\s+ram)$/i.test(text)) return executeSystemStatusFact('ram');
  if (/^(?:zu[żz]ycie\s+cpu|procesor|sprawd[źz]\s+cpu)$/i.test(text)) return executeSystemStatusFact('cpu');
  if (/^(?:miejsce\s+na\s+dysku|sprawd[źz]\s+dysk|dysk)$/i.test(text)) return executeSystemStatusFact('disk');
  if (/^(?:kt[óo]ra\s+godzina|jaka\s+godzina|czas)$/i.test(text)) return executeSystemStatusFact('time');
  if (/^(?:jaka\s+(?:jest\s+)?data|kt[óo]ry\s+dzi[śs]|dzisiejsza\s+data)$/i.test(text)) return executeSystemStatusFact('date');
  if (/^(?:moje\s+ip|jakie\s+mam\s+ip|adres\s+ip)$/i.test(text)) return executeSystemStatusFact('ip');
  if (/^(?:jakie\s+wi-?fi|nazwa\s+wi-?fi|sie[ćc]\s+wi-?fi)$/i.test(text)) return executeSystemStatusFact('wifi');
  if (/^(?:status\s+komputera|status\s+pc|sprawd[źz]\s+komputer)$/i.test(text)) return executeSystemStatusFact('all');

  return null;
}
