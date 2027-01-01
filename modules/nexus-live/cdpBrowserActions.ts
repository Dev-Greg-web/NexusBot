import fs from 'node:fs';
import path from 'node:path';
import { CHROME_CDP_PORT, CHROME_CDP_URL, CHROME_PROFILE_DIR, openChromeSession } from '../computer-use/chromeSession.ts';
import { wrapUntrustedScreenContent } from '../computer-use/screenContentGuard.ts';
import { assertPublicHttpUrl } from '../browser/ssrfGuard.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { closeChromeWindowVerifiedHelper } from './cdpCloseHelper.ts';
import { buildClickTextScript, READ_PAGE_SCRIPT } from './cdpDomScripts.ts';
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

async function closeChromeWindowVerified(): Promise<{ ok: boolean; summary: string }> {
  return closeChromeWindowVerifiedHelper({
    getConnectedBrowser: () => (cachedBrowser && cachedBrowser.isConnected() ? cachedBrowser : null),
    clearCache: () => { cachedBrowser = null; lastActivePage = null; },
    resolveEndpoint: resolveCdpEndpoint,
    connectOverCdp: async (ep) => {
      const pw = await import('playwright');
      return (await pw.chromium.connectOverCDP(ep)) as unknown as CdpBrowser;
    },
  });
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
        const script = buildClickTextScript(text);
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
