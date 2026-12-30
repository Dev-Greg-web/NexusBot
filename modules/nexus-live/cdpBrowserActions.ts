import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME_CDP_PORT, CHROME_CDP_URL, CHROME_PROFILE_DIR, openChromeSession } from '../computer-use/chromeSession.ts';
import { wrapUntrustedScreenContent } from '../computer-use/screenContentGuard.ts';
import { assertPublicHttpUrl } from '../browser/ssrfGuard.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { controlBrowserMedia, searchYouTubeWithResults, selectYouTubeResult, type CdpPageLike } from './cdpYoutubeActions.ts';
import { fillBrowserCredentials } from './cdpAuthLogin.ts';

type CdpBrowser = {
  contexts: () => Array<{ pages: () => CdpPage[]; newPage: () => Promise<CdpPage> }>;
  isConnected: () => boolean;
  close?: () => Promise<void>;
  newBrowserCDPSession?: () => Promise<{ send: (method: string) => Promise<unknown> }>;
};

type CdpPage = CdpPageLike & {
  goBack?: (opts?: { waitUntil?: string; timeout?: number }) => Promise<unknown>;
  reload?: (opts?: { waitUntil?: string; timeout?: number }) => Promise<unknown>;
  close?: () => Promise<void>;
  isClosed?: () => boolean;
  waitForLoadState?: (state: string, opts?: { timeout?: number }) => Promise<void>;
  keyboard: { type: (text: string) => Promise<void>; press: (key: string) => Promise<void> };
};

let cachedBrowser: CdpBrowser | null = null;
let lastActivePage: CdpPage | null = null;

function setActivePage(page: CdpPage | null): void {
  lastActivePage = page;
}

function getActivePage(pages: CdpPage[]): CdpPage | null {
  if (lastActivePage && pages.includes(lastActivePage) && !lastActivePage.isClosed?.()) {
    return lastActivePage;
  }
  const visible = [...pages].reverse().find((p) => {
    const u = p.url().toLowerCase();
    return !u.startsWith('chrome://') && !u.startsWith('about:');
  });
  return visible ?? pages[pages.length - 1] ?? null;
}

function readDevToolsActivePortWsUrl(): string | null {
  try {
    const filePath = path.join(CHROME_PROFILE_DIR, 'DevToolsActivePort');
    if (!fs.existsSync(filePath)) return null;
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) return null;
    const port = Number(lines[0]);
    const wsPath = lines[1];
    if (!Number.isFinite(port) || port <= 0 || !wsPath.startsWith('/')) return null;
    return `ws://127.0.0.1:${port}${wsPath}`;
  } catch {
    return null;
  }
}

async function resolveCdpEndpoint(timeoutMs = 5000): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${CHROME_CDP_URL}/json/version`);
      if (res.ok) return CHROME_CDP_URL;
    } catch { /* Not ready yet */ }
    const wsUrl = readDevToolsActivePortWsUrl();
    if (wsUrl) return wsUrl;
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

async function getBrowser(): Promise<CdpBrowser> {
  if (cachedBrowser && cachedBrowser.isConnected()) return cachedBrowser;
  let endpoint = await resolveCdpEndpoint(600);
  if (!endpoint) {
    const launched = openChromeSession();
    if (!launched.ok) throw new Error(launched.error || `Nie udało się uruchomić Chrome CDP (port ${CHROME_CDP_PORT}).`);
    endpoint = await resolveCdpEndpoint(3500);
  }
  if (!endpoint) {
    throw new Error(`Nie udało się połączyć z Chrome CDP (${CHROME_CDP_URL}).`);
  }
  const pw = await import('playwright');
  const browser = (await pw.chromium.connectOverCDP(endpoint)) as unknown as CdpBrowser;
  cachedBrowser = browser;
  return browser;
}

async function getAllPages(): Promise<CdpPage[]> {
  const browser = await getBrowser();
  const ctx = browser.contexts()[0];
  return ctx ? ctx.pages() : [];
}

const READ_PAGE_SCRIPT = `(function() {
  var items = [];
  var seen = {};
  var skipRe = /^(arrow_drop_down|arrow_drop_up|more_vert|more_horiz|menu|close|search|add|edit|delete|settings|home|help|share|star|check|chevron_left|chevron_right|expand_more|expand_less)$/i;
  var els = document.querySelectorAll('h1, h2, h3, button, a, [role="link"], [role="button"], [role="listitem"], [role="article"], mat-card, [tabindex="0"]');
  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    var raw = (el.textContent || el.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ');
    if (!raw || raw.length > 120) continue;
    if (/^Google (Account:|apps$)/i.test(raw) || skipRe.test(raw)) continue;
    var key = raw.toLowerCase();
    if (seen[key]) continue;
    seen[key] = true;
    items.push(el.tagName.toLowerCase() + ': ' + raw);
    if (items.join('\\n').length > 3400) break;
  }
  return items.join('\\n').slice(0, 3500);
})()`;

async function waitForSpaAndSnapshot(page: CdpPage): Promise<string> {
  if (page.waitForLoadState) {
    await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
  }
  let snapshot = await page.evaluate<string>(READ_PAGE_SCRIPT as unknown as () => string).catch(() => '');
  const lineCount = snapshot ? snapshot.split('\n').filter(Boolean).length : 0;
  if (lineCount < 10 && page.waitForTimeout) {
    await page.waitForTimeout(800);
    snapshot = await page.evaluate<string>(READ_PAGE_SCRIPT as unknown as () => string).catch(() => '');
  }
  return snapshot ? wrapUntrustedScreenContent('browser_read_dom', snapshot) : '';
}

function countVisibleChromeWindows(): number {
  if (process.platform !== 'win32') return 0;
  const res = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', '@(Get-Process -Name chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }).Count'],
    { encoding: 'utf8', windowsHide: true, timeout: 4000 },
  );
  const n = Number((res.stdout || '').trim());
  return Number.isFinite(n) ? n : 0;
}

async function closeChromeWindowVerified(): Promise<{ ok: boolean; summary: string }> {
  const initialWindows = countVisibleChromeWindows();
  let hadCdp = false;
  try {
    const browser = cachedBrowser && cachedBrowser.isConnected() ? cachedBrowser : null;
    cachedBrowser = null;
    lastActivePage = null;
    const targetBrowser = browser ?? (await (async () => {
      const ep = await resolveCdpEndpoint(400);
      if (!ep) return null;
      const pw = await import('playwright');
      return (await pw.chromium.connectOverCDP(ep)) as unknown as CdpBrowser;
    })());
    if (targetBrowser) {
      hadCdp = true;
      if (targetBrowser.newBrowserCDPSession) {
        const cdp = await targetBrowser.newBrowserCDPSession();
        await cdp.send('Browser.close').catch(() => {});
      }
      if (targetBrowser.close) await targetBrowser.close().catch(() => {});
    }
  } catch {
    cachedBrowser = null;
    lastActivePage = null;
  }

  if (!hadCdp && initialWindows === 0) {
    return { ok: true, summary: 'Przeglądarka Chrome jest już zamknięta.' };
  }

  await new Promise((r) => setTimeout(r, 450));
  const stillCdp = Boolean(await resolveCdpEndpoint(250));
  const remainingWindows = countVisibleChromeWindows();

  if (process.platform === 'win32' && (stillCdp || remainingWindows > 0)) {
    const ps = [
      '$dir = $env:NEXUS_CHROME_DIR; $port = $env:NEXUS_CHROME_PORT',
      '$cdpProcs = @(Get-CimInstance Win32_Process -Filter "Name=\'chrome.exe\'" -ErrorAction SilentlyContinue | Where-Object { ($dir -and $_.CommandLine -like "*$dir*") -or ($port -and $_.CommandLine -like "*--remote-debugging-port=$port*") })',
      'if ($cdpProcs.Count -gt 0) { $cdpProcs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } }',
      'else { $wins = @(Get-Process -Name chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }); $wins | ForEach-Object { $_.CloseMainWindow() | Out-Null }; Start-Sleep -Milliseconds 700 }',
    ].join('; ');
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      env: { ...process.env, NEXUS_CHROME_DIR: CHROME_PROFILE_DIR, NEXUS_CHROME_PORT: String(CHROME_CDP_PORT) },
      windowsHide: true,
      timeout: 6000,
    });
    await new Promise((r) => setTimeout(r, 350));
  }

  const afterCdp = Boolean(await resolveCdpEndpoint(250));
  const afterWindows = countVisibleChromeWindows();
  if (!afterCdp && (afterWindows === 0 || (hadCdp && afterWindows < initialWindows))) {
    return { ok: true, summary: 'Zamknięto przeglądarkę Chrome.' };
  }
  return { ok: false, summary: 'Nie udało się zamknąć przeglądarki Chrome — okno nadal jest otwarte.' };
}

export async function cdpBrowserAction(
  name: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; summary: string; data?: unknown }> {
  if (killSwitch.isStopped()) return { ok: false, summary: 'Zablokowano przez Emergency Stop.' };
  try {
    switch (name) {
      case 'browser_list_tabs': {
        const pages = await getAllPages();
        const tabs = await Promise.all(pages.map(async (p, index) => ({ index, title: await p.title().catch(() => ''), url: p.url() })));
        return { ok: true, summary: `Otwarte karty (${tabs.length})`, data: tabs };
      }
      case 'browser_open_url': {
        let url = String(args.url || '').trim();
        if (!/^https?:\/\//i.test(url)) return { ok: false, summary: 'Nieprawidłowy URL.' };
        try {
          await assertPublicHttpUrl(url);
        } catch (err) {
          return { ok: false, summary: `Zablokowano niedozwolony URL (SSRF guard): ${err instanceof Error ? err.message : String(err)}` };
        }
        const parsedHost = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
        if (parsedHost === 'notebooklm.com' || parsedHost === 'app.notebooklm.com') url = 'https://notebooklm.google.com/';
        const host = new URL(url).hostname.replace(/^www\./, '');
        const matchHosts = new Set([host]);
        if (host === 'notebooklm.google.com' || host === 'notebook.google.com') {
          matchHosts.add('notebooklm.google.com');
          matchHosts.add('notebook.google.com');
        }
        const pages = await getAllPages();
        const existing = pages.find((p) => {
          try { return matchHosts.has(new URL(p.url()).hostname.replace(/^www\./, '')); }
          catch { return p.url().includes(host); }
        });
        const page = existing ?? (await (await getBrowser()).contexts()[0].newPage());
        if (!existing) await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
        await page.bringToFront();
        setActivePage(page);
        const snapshot = await waitForSpaAndSnapshot(page);
        const extra = snapshot ? `\nWidoczne elementy:\n${snapshot.slice(0, 1200)}` : '';
        return { ok: true, summary: `${existing ? 'Przełączono na istniejącą kartę' : 'Otwarto nową kartę'}: ${page.url()}${extra}`, data: snapshot };
      }
      case 'browser_switch_tab': {
        const query = String(args.query || '').trim().toLowerCase();
        const pages = await getAllPages();
        for (const p of pages) {
          const title = (await p.title().catch(() => '')).toLowerCase();
          if (title.includes(query) || p.url().toLowerCase().includes(query)) {
            await p.bringToFront();
            setActivePage(p);
            return { ok: true, summary: `Przełączono na kartę: ${p.url()}` };
          }
        }
        return { ok: false, summary: `Nie znaleziono karty pasującej do: ${args.query}` };
      }
      case 'browser_read_page': {
        const page = getActivePage(await getAllPages());
        if (!page) return { ok: false, summary: 'Brak otwartych kart.' };
        const raw = await page.evaluate<string>(READ_PAGE_SCRIPT as unknown as () => string);
        const guarded = raw ? wrapUntrustedScreenContent('browser_read_dom', raw) : '(pusta strona)';
        return { ok: true, summary: guarded, data: guarded };
      }
      case 'browser_click_text': {
        const text = String(args.text || '').trim();
        if (!text) return { ok: false, summary: 'Brak tekstu do kliknięcia.' };
        const pages = await getAllPages();
        const active = getActivePage(pages);
        const targetPages = [
          ...(active ? [active] : []),
          ...[...pages].reverse().filter((p) => p !== active && !/^(chrome|about):/i.test(p.url())),
        ];
        const script = `(function(queryRaw) {
          var q = String(queryRaw || '').toLowerCase().replace(/[\\s\\u00a0]+/g, '');
          if (!q) return null;
          var els = document.querySelectorAll('h1, h2, h3, a, button, span, div, mat-card, [role="link"], [role="button"], [aria-label]');
          var bestExact = null, bestPartial = null;
          for (var i = 0; i < els.length; i++) {
            var el = els[i], rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) continue;
            var st = window.getComputedStyle(el);
            if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) continue;
            var rawText = (el.textContent || el.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ');
            if (!rawText || rawText.length > 200) continue;
            var nt = rawText.toLowerCase().replace(/[\\s\\u00a0]+/g, '');
            var aria = (el.getAttribute('aria-label') || '').toLowerCase().replace(/[\\s\\u00a0]+/g, '');
            var area = rect.width * rect.height;
            if (nt === q || aria === q) { if (!bestExact || area < bestExact.area) bestExact = { el: el, area: area, label: rawText }; }
            else if (nt.indexOf(q) !== -1 || (aria && aria.indexOf(q) !== -1)) { if (!bestPartial || area < bestPartial.area) bestPartial = { el: el, area: area, label: rawText }; }
          }
          var chosen = bestExact || bestPartial;
          if (!chosen) return null;
          chosen.el.scrollIntoView({ block: 'center', behavior: 'instant' });
          var r = chosen.el.getBoundingClientRect();
          var anchor = chosen.el.closest ? chosen.el.closest('a[href]') : null;
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), label: chosen.label.slice(0, 80), href: anchor ? anchor.href : null };
        })(${JSON.stringify(text)})`;
        const deadline = Date.now() + 1500;
        do {
          for (const p of targetPages) {
            const hit = await p.evaluate<{ x: number; y: number; label: string; href: string | null } | null>(script as unknown as () => { x: number; y: number; label: string; href: string | null } | null);
            if (hit) {
              await p.bringToFront();
              setActivePage(p);
              await p.mouse.click(hit.x, hit.y);
              if (p.waitForTimeout) await p.waitForTimeout(300);
              return { ok: true, summary: `Kliknięto "${hit.label}"${hit.href ? ` (href: ${hit.href})` : ''} → ${p.url()}` };
            }
          }
          if (Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
        } while (Date.now() < deadline);
        return { ok: false, summary: `Nie znaleziono elementu "${text}" w otwartych kartach.` };
      }
      case 'browser_type': {
        const page = getActivePage(await getAllPages());
        if (!page) return { ok: false, summary: 'Brak aktywnej karty.' };
        const text = String(args.text || '');
        const submit = Boolean(args.submit);
        await page.keyboard.type(text);
        if (submit) await page.keyboard.press('Enter');
        return { ok: true, summary: `Wpisano tekst (${text.length} zn.)${submit ? ' + Enter' : ''}` };
      }
      case 'browser_search_youtube':
        return searchYouTubeWithResults(args, {
          getAllPages,
          newPage: async () => (await getBrowser()).contexts()[0].newPage(),
          setActivePage: (p) => setActivePage(p as CdpPage),
        });
      case 'browser_select_youtube_result':
        return selectYouTubeResult(args, {
          getAllPages,
          getActivePage: (ps) => getActivePage(ps as CdpPage[]),
          setActivePage: (p) => setActivePage(p as CdpPage),
        });
      case 'browser_go_back': {
        const page = getActivePage(await getAllPages());
        if (!page) return { ok: false, summary: 'Brak aktywnej karty.' };
        const prevUrl = page.url();
        await page.bringToFront();
        if (/^https?:\/\/(?:notebook|notebooklm)\.google\.com\/notebook\//i.test(prevUrl)) {
          await page.goto('https://notebook.google.com/', { waitUntil: 'domcontentloaded', timeout: 10_000 });
          const snapshot = await waitForSpaAndSnapshot(page);
          return { ok: true, summary: `Wrócono na listę notatników.${snapshot ? `\nWidoczne elementy:\n${snapshot.slice(0, 1200)}` : ''}`, data: snapshot };
        }
        const res = page.goBack ? await page.goBack({ waitUntil: 'domcontentloaded', timeout: 5000 }).catch(() => null) : null;
        if (!res) await page.evaluate('history.back()' as unknown as () => void).catch(() => {});
        return { ok: true, summary: 'Cofnięto do poprzedniej strony.' };
      }
      case 'browser_close_tab': {
        const pages = await getAllPages();
        if (pages.length <= 1) return { ok: false, summary: 'Nie zamykam ostatniej karty przeglądarki. Jeśli chcesz zamknąć Chrome, użyj browser_close_window.' };
        const page = getActivePage(pages);
        if (!page || !page.close) return { ok: false, summary: 'Brak aktywnej karty do zamknięcia.' };
        await page.close();
        if (lastActivePage === page) lastActivePage = null;
        return { ok: true, summary: 'Zamknięto aktywną kartę.' };
      }
      case 'browser_reload': {
        const page = getActivePage(await getAllPages());
        if (!page) return { ok: false, summary: 'Brak aktywnej karty.' };
        await page.bringToFront();
        if (page.reload) await page.reload({ waitUntil: 'domcontentloaded', timeout: 10_000 });
        else await page.evaluate('location.reload()' as unknown as () => void);
        return { ok: true, summary: 'Odświeżono aktywną kartę.' };
      }
      case 'browser_scroll': {
        const direction = String(args.direction || 'down').toLowerCase() === 'up' ? 'up' : 'down';
        const page = getActivePage(await getAllPages());
        if (!page) return { ok: false, summary: 'Brak aktywnej karty.' };
        await page.evaluate(`window.scrollBy(0, ${direction === 'up' ? -650 : 650})` as unknown as () => void);
        return { ok: true, summary: direction === 'up' ? 'Przewinięto stronę w górę.' : 'Przewinięto stronę w dół.' };
      }
      case 'browser_close_window':
        return closeChromeWindowVerified();
      case 'browser_media_control':
        return controlBrowserMedia(String(args.action || 'toggle_play'), await getAllPages());
      case 'browser_fill_credentials':
        return fillBrowserCredentials(args, {
          getAllPages: getAllPages as never,
          getActivePage: getActivePage as never,
          setActivePage: setActivePage as never,
        });
      default:
        return { ok: false, summary: `Nieznane narzędzie CDP: ${name}` };
    }
  } catch (err) {
    const cleanMsg = (err instanceof Error ? err.message : String(err))
      .replace(/Call log:[\s\S]*$/i, '')
      .replace(/\u001b\[[0-9;]*m/g, '')
      .trim();
    return { ok: false, summary: `Błąd CDP (${name}): ${cleanMsg}` };
  }
}
