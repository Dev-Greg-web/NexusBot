import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { cdpBrowserAction } from '../nexus-live/cdpBrowserActions.ts';
import {
  offlineCloudUnavailable,
  offlineEmergencyStop,
  offlineError,
  offlineFact,
  offlineOk,
  type OfflineActionResult,
} from './offlineActionResult.ts';

export type BrowserOfflineOp =
  | 'new_tab' | 'reopen_tab' | 'duplicate_tab' | 'mute_tab' | 'pin_tab'
  | 'list_tabs' | 'switch_tab' | 'go_forward' | 'open_incognito'
  | 'scroll_top' | 'scroll_bottom' | 'zoom_in' | 'zoom_out' | 'zoom_reset'
  | 'find_on_page' | 'copy_url' | 'save_page_pdf'
  | 'search_google' | 'search_youtube' | 'pick_yt_result'
  | 'media_seek_fwd' | 'media_seek_back' | 'media_fullscreen'
  | 'media_speed_up' | 'media_speed_down' | 'media_subtitles';

export interface ParsedBrowserOfflineIntent {
  op: BrowserOfflineOp;
  query?: string;
  index?: number;
}

const ORDINAL_MAP: Record<string, number> = {
  pierwszy: 1, '1': 1, jeden: 1,
  drugi: 2, '2': 2, dwa: 2,
  trzeci: 3, '3': 3, trzy: 3,
  czwarty: 4, '4': 4, cztery: 4,
  piąty: 5, piaty: 5, '5': 5, pięć: 5, piec: 5,
};

export function parseBrowserOfflineIntent(rawText: string): ParsedBrowserOfflineIntent | null {
  const t = rawText.trim().replace(/[.!?]+$/g, '').trim();
  if (!t) return null;

  // Karty
  if (/^(?:nowa\s+karta|otw[óo]rz\s+now[ąa]\s+kart[ęe]|new\s+tab)$/i.test(t)) return { op: 'new_tab' };
  if (/^(?:przywr[óo][ćc]\s+(?:zamkni[ęe]t[ąa]\s+)?kart[ęe]|otw[óo]rz\s+ponownie\s+kart[ęe]|reopen\s+tab)$/i.test(t)) return { op: 'reopen_tab' };
  if (/^(?:duplikuj\s+kart[ęe]|zduplikuj\s+kart[ęe]|duplicate\s+tab)$/i.test(t)) return { op: 'duplicate_tab' };
  if (/^(?:wycisz\s+kart[ęe]|odcisz\s+kart[ęe]|mute\s+tab)$/i.test(t)) return { op: 'mute_tab' };
  if (/^(?:przypnij\s+kart[ęe]|odepnij\s+kart[ęe]|pin\s+tab)$/i.test(t)) return { op: 'pin_tab' };
  if (/^(?:lista\s+kart|poka[żz]\s+karty|list\s+tabs)$/i.test(t)) return { op: 'list_tabs' };
  if (/^(?:do\s+przodu|przejd[źz]\s+do\s+przodu|go\s+forward)$/i.test(t)) return { op: 'go_forward' };
  if (/^(?:otw[óo]rz\s+incognito|tryb\s+incognito|nowe\s+okno\s+incognito)$/i.test(t)) return { op: 'open_incognito' };
  let m = /^prze[łl][ąa]cz\s+(?:na\s+)?kart[ęe]\s+(.+)$/i.exec(t);
  if (m) return { op: 'switch_tab', query: m[1].trim() };

  // Strona
  if (/^(?:przewi[ńn]\s+na\s+(?:sam[ąa]\s+)?g[óo]r[ęe]|na\s+pocz[ąa]tek\s+strony|scroll\s+top)$/i.test(t)) return { op: 'scroll_top' };
  if (/^(?:przewi[ńn]\s+na\s+(?:sam\s+)?d[óo][łl]|na\s+koniec\s+strony|scroll\s+bottom)$/i.test(t)) return { op: 'scroll_bottom' };
  if (/^(?:powi[ęe]ksz\s+stron[ęe]|zoom\s+in)$/i.test(t)) return { op: 'zoom_in' };
  if (/^(?:pomniejsz\s+stron[ęe]|zoom\s+out)$/i.test(t)) return { op: 'zoom_out' };
  if (/^(?:zresetuj\s+(?:zoom|powi[ęe]kszenie)|zoom\s+reset)$/i.test(t)) return { op: 'zoom_reset' };
  if (/^(?:skopiuj\s+(?:link|url|adres\s+strony)|copy\s+url)$/i.test(t)) return { op: 'copy_url' };
  if (/^(?:zapisz\s+stron[ęe]\s+jako\s+pdf|eksportuj\s+do\s+pdf|save\s+page\s+pdf)$/i.test(t)) return { op: 'save_page_pdf' };
  m = /^(?:znajd[źz]|szukaj)\s+na\s+stronie\s+(.+)$/i.exec(t);
  if (m) return { op: 'find_on_page', query: m[1].trim() };

  // Wyszukiwanie 0 LLM
  m = /^wyszukaj\s+(?:w\s+|na\s+)?google\s+(.+)$/i.exec(t);
  if (m) return { op: 'search_google', query: m[1].trim() };
  m = /^(?:wyszukaj|szukaj)\s+na\s+youtube\s+(.+)$/i.exec(t);
  if (m) return { op: 'search_youtube', query: m[1].trim() };
  m = /^(?:w[łl][ąa]cz|otw[óo]rz|pu[śs][ćc]|wybierz)\s+(?:ten\s+)?(pierwszy|drugi|trzeci|czwarty|pi[ąa]ty|[1-5])(?:\s+(?:film|wynik))?$/i.exec(t);
  if (m) {
    const idx = ORDINAL_MAP[m[1].toLowerCase()];
    if (idx) return { op: 'pick_yt_result', index: idx };
  }

  // Media wideo
  if (/^(?:przewi[ńn]\s+(?:do\s+przodu|o\s+10\s*s)|plus\s+10\s*sekund|seek\s+forward)$/i.test(t)) return { op: 'media_seek_fwd' };
  if (/^(?:cofnij\s+(?:film|wideo|o\s+10\s*s)|minus\s+10\s*sekund|seek\s+back)$/i.test(t)) return { op: 'media_seek_back' };
  if (/^(?:pe[łl]ny\s+ekran|fullscreen|media\s+fullscreen)$/i.test(t)) return { op: 'media_fullscreen' };
  if (/^(?:przyspiesz\s+(?:film|wideo)|szybciej|speed\s+up)$/i.test(t)) return { op: 'media_speed_up' };
  if (/^(?:zwolnij\s+(?:film|wideo)|wolniej|speed\s+down)$/i.test(t)) return { op: 'media_speed_down' };
  if (/^(?:w[łl][ąa]cz\s+napisy|wy[łl][ąa]cz\s+napisy|napisy|subtitles)$/i.test(t)) return { op: 'media_subtitles' };

  return null;
}

function sendKeysPs(keys: string): boolean {
  const r = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', `$ws = New-Object -ComObject WScript.Shell; $ws.SendKeys($env:NX_KEYS)`],
    { env: { ...process.env, NX_KEYS: keys }, windowsHide: true, timeout: 4000 },
  );
  return r.status === 0;
}

export function isValidPdfFile(filePath: string): boolean {
  try {
    if (!existsSync(filePath)) return false;
    return readFileSync(filePath).subarray(0, 5).toString('ascii') === '%PDF-';
  } catch {
    return false;
  }
}

export async function executeBrowserOfflineIntent(intent: ParsedBrowserOfflineIntent): Promise<OfflineActionResult> {
  const started = performance.now();
  const action = `browser:${intent.op}`;
  if (getRuntimeConfig().isCloud) return offlineCloudUnavailable(action, performance.now() - started);
  try { killSwitch.assertAuthorized(); } catch { return offlineEmergencyStop(action, performance.now() - started); }

  const { op, query, index } = intent;
  if (op === 'list_tabs') {
    const r = await cdpBrowserAction('browser_list_tabs', {});
    if (!r.ok) return offlineError(action, 'ACTION_FAILED', r.summary, performance.now() - started, true);
    const tabs = Array.isArray(r.data) ? (r.data as Array<{ title?: string }>) : [];
    return offlineFact(action, `Karty (${tabs.length}): ${tabs.slice(0, 5).map((tb) => tb.title || 'Karta').join(', ')}.`, performance.now() - started, r.data);
  }
  if (op === 'switch_tab') {
    const r = await cdpBrowserAction('browser_switch_tab', { query: query ?? '' });
    return r.ok ? offlineOk(action, performance.now() - started) : offlineError(action, 'ACTION_FAILED', r.summary, performance.now() - started, true);
  }
  if (op === 'search_google') {
    const url = `https://www.google.com/search?q=${encodeURIComponent(query ?? '')}`;
    const r = await cdpBrowserAction('browser_open_url', { url });
    return r.ok ? offlineOk(action, performance.now() - started) : offlineError(action, 'ACTION_FAILED', r.summary, performance.now() - started, true);
  }
  if (op === 'search_youtube') {
    const r = await cdpBrowserAction('browser_search_youtube', { query: query ?? '', playFirst: false });
    return r.ok ? offlineFact(action, r.summary.split('\n')[0] || 'Gotowe.', performance.now() - started, r.data) : offlineError(action, 'ACTION_FAILED', r.summary, performance.now() - started, true);
  }
  if (op === 'pick_yt_result') {
    const r = await cdpBrowserAction('browser_select_youtube_result', { index: index ?? 1 });
    return r.ok ? offlineOk(action, performance.now() - started) : offlineError(action, 'ACTION_FAILED', r.summary, performance.now() - started, true);
  }
  if (op === 'save_page_pdf') {
    const outPath = path.join(os.homedir(), 'Downloads', `Strona_${Date.now()}.pdf`);
    const r = await cdpBrowserAction('browser_list_tabs', {});
    const tabs = Array.isArray(r.data) ? (r.data as Array<{ id?: string; targetId?: string; url?: string }>) : [];
    const activeTab = tabs[tabs.length - 1];
    const activeUrl = activeTab?.url;
    if (!activeUrl || !/^https?:\/\//i.test(activeUrl)) {
      return offlineError(action, 'ACTION_FAILED', 'brak aktywnej strony HTTP(S) do zapisu PDF', performance.now() - started, true);
    }
    try {
      const { ChromeCdpClient } = await import('../browser/chromeCdpClient.ts');
      const { CHROME_CDP_URL } = await import('../computer-use/chromeSession.ts');
      const port = Number(new URL(CHROME_CDP_URL).port || 9222);
      const client = new ChromeCdpClient();
      try {
        const targetId = activeTab.targetId ?? activeTab.id ?? '';
        const pdfRes = await client.send(port, targetId, 'Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
        if (typeof pdfRes.data !== 'string' || !pdfRes.data) {
          return offlineError(action, 'ACTION_FAILED', 'CDP Page.printToPDF nie zwrócił danych PDF', performance.now() - started);
        }
        writeFileSync(outPath, Buffer.from(pdfRes.data, 'base64'));
      } finally {
        client.abortAll('save_page_pdf completed');
      }
      if (!isValidPdfFile(outPath)) return offlineError(action, 'ACTION_FAILED', 'zapisany plik nie ma nagłówka %PDF-', performance.now() - started);
      return offlineFact(action, `Zapisano: ${path.basename(outPath)}.`, performance.now() - started, { path: outPath });
    } catch (err) {
      return offlineError(action, 'ACTION_FAILED', err instanceof Error ? err.message : String(err), performance.now() - started, true);
    }
  }

  const shortcutMap: Partial<Record<BrowserOfflineOp, string>> = {
    new_tab: '^t',
    reopen_tab: '^+t',
    duplicate_tab: '%d%+{ENTER}',
    go_forward: '%{RIGHT}',
    open_incognito: '^+n',
    scroll_top: '^{HOME}',
    scroll_bottom: '^{END}',
    zoom_in: '^{+}',
    zoom_out: '^{-}',
    zoom_reset: '^0',
    copy_url: '^l^c',
    media_seek_fwd: 'l',
    media_seek_back: 'j',
    media_fullscreen: 'f',
    media_speed_up: '+>',
    media_speed_down: '+<',
    media_subtitles: 'c',
  };

  if (op === 'find_on_page') {
    const ok = sendKeysPs('^f') && (!query || sendKeysPs(query));
    return ok ? offlineOk(action, performance.now() - started) : offlineError(action, 'ACTION_FAILED', 'nie udało się otworzyć wyszukiwania', performance.now() - started);
  }
  if (op === 'mute_tab' || op === 'pin_tab') {
    return offlineError(action, 'ACTION_FAILED', 'akcja wymaga rozszerzenia lub kliknięcia w kartę', performance.now() - started, true);
  }
  const key = shortcutMap[op];
  if (key) {
    return sendKeysPs(key) ? offlineOk(action, performance.now() - started) : offlineError(action, 'ACTION_FAILED', 'nie udało się wysłać skrótu przeglądarki', performance.now() - started);
  }
  return offlineError(action, 'ACTION_FAILED', `nieobsługiwana akcja przeglądarki: ${op}`, performance.now() - started);
}

export async function matchBrowserOfflineCommand(rawText: string): Promise<OfflineActionResult | null> {
  const intent = parseBrowserOfflineIntent(rawText);
  if (!intent) return null;
  return executeBrowserOfflineIntent(intent);
}
