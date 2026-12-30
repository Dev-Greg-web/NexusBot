export interface CdpPageLike {
  url: () => string;
  title: () => Promise<string>;
  goto: (url: string, opts?: { waitUntil?: string; timeout?: number }) => Promise<unknown>;
  bringToFront: () => Promise<void>;
  waitForTimeout?: (ms: number) => Promise<void>;
  evaluate: <T, A = undefined>(fn: (arg: A) => T, arg?: A) => Promise<T>;
  mouse: { click: (x: number, y: number) => Promise<void> };
}

export interface YouTubeResultItem {
  index: number;
  title: string;
  channel: string;
  href: string;
}

const SCRAPE_YT_RESULTS_SCRIPT = `(function() {
  var out = [];
  var nodes = document.querySelectorAll('ytd-video-renderer');
  for (var i = 0; i < nodes.length && out.length < 5; i++) {
    var link = nodes[i].querySelector('a#video-title');
    if (!link) continue;
    var title = (link.textContent || link.getAttribute('title') || '').trim().replace(/\\s+/g, ' ');
    var href = link.href || '';
    if (!title || !href) continue;
    var chEl = nodes[i].querySelector('ytd-channel-name a, #channel-name a, #text.ytd-channel-name');
    var channel = chEl ? (chEl.textContent || '').trim().replace(/\\s+/g, ' ') : '';
    out.push({ index: out.length + 1, title: title.slice(0, 120), channel: channel.slice(0, 60), href: href });
  }
  return out;
})()`;

let lastYouTubeResults: YouTubeResultItem[] = [];

export function getLastYouTubeResults(): YouTubeResultItem[] {
  return [...lastYouTubeResults];
}

async function waitForYouTubeResults(page: CdpPageLike, timeoutMs = 4500): Promise<YouTubeResultItem[]> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const items = await page
      .evaluate<YouTubeResultItem[]>(SCRAPE_YT_RESULTS_SCRIPT as unknown as () => YouTubeResultItem[])
      .catch(() => []);
    if (Array.isArray(items) && items.length > 0) return items;
    await new Promise((r) => setTimeout(r, 250));
  }
  return [];
}

export async function searchYouTubeWithResults(
  args: Record<string, unknown>,
  deps: {
    getAllPages: () => Promise<CdpPageLike[]>;
    newPage: () => Promise<CdpPageLike>;
    setActivePage: (page: CdpPageLike) => void;
  },
): Promise<{ ok: boolean; summary: string; data?: unknown }> {
  const query = String(args.query || '').trim();
  if (!query) return { ok: false, summary: 'Brak frazy do wyszukania na YouTube.' };
  const playFirst = Boolean(args.playFirst);
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;

  const pages = await deps.getAllPages();
  const existingYt = pages.find((p) => {
    try {
      return new URL(p.url()).hostname.replace(/^www\./, '').toLowerCase() === 'youtube.com';
    } catch {
      return false;
    }
  });
  const page = existingYt ?? (await deps.newPage());
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
  await page.bringToFront();
  deps.setActivePage(page);

  const results = await waitForYouTubeResults(page);
  lastYouTubeResults = results;

  if (results.length === 0) {
    return { ok: true, summary: `Otwarto wyniki YouTube dla „${query}”, ale nie odczytano jeszcze listy filmów.`, data: [] };
  }

  if (playFirst) {
    const first = results[0];
    await page.goto(first.href, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    await page.bringToFront();
    const verifiedWatch = page.url().includes('/watch') || page.url().includes('/shorts');
    return verifiedWatch
      ? { ok: true, summary: `Włączyłem film: ${first.title}${first.channel ? ` (${first.channel})` : ''}.`, data: { played: first, results } }
      : { ok: false, summary: `Wyszukano „${query}”, ale nie udało się uruchomić pierwszego filmu.`, data: { results } };
  }

  const listLines = results.map((r) => `${r.index}. ${r.title}${r.channel ? ` — ${r.channel}` : ''}`).join('\n');
  return {
    ok: true,
    summary: `Znalazłem na YouTube dla „${query}”:\n${listLines}\nPowiedz numer lub tytuł filmu, który mam włączyć.`,
    data: results,
  };
}

export async function selectYouTubeResult(
  args: Record<string, unknown>,
  deps: {
    getAllPages: () => Promise<CdpPageLike[]>;
    getActivePage: (pages: CdpPageLike[]) => CdpPageLike | null;
    setActivePage: (page: CdpPageLike) => void;
  },
): Promise<{ ok: boolean; summary: string; data?: unknown }> {
  const pages = await deps.getAllPages();
  const ytPage =
    pages.find((p) => p.url().includes('youtube.com/results')) ??
    pages.find((p) => p.url().includes('youtube.com')) ??
    deps.getActivePage(pages);
  if (!ytPage) return { ok: false, summary: 'Brak otwartej karty YouTube.' };

  let results = lastYouTubeResults;
  if (results.length === 0 || ytPage.url().includes('youtube.com/results')) {
    const fresh = await waitForYouTubeResults(ytPage, 2500);
    if (fresh.length > 0) {
      results = fresh;
      lastYouTubeResults = fresh;
    }
  }
  if (results.length === 0) {
    return { ok: false, summary: 'Brak listy wyników YouTube do wyboru. Najpierw wyszukaj filmy.' };
  }

  const rawIdx = typeof args.index === 'number' ? Math.round(args.index) : Number(args.index);
  const query = String(args.query || '').trim().toLowerCase();
  let chosen: YouTubeResultItem | undefined;
  if (Number.isInteger(rawIdx) && rawIdx >= 1 && rawIdx <= results.length) {
    chosen = results[rawIdx - 1];
  } else if (query) {
    chosen = results.find(
      (r) => r.title.toLowerCase().includes(query) || r.channel.toLowerCase().includes(query),
    );
  }
  if (!chosen) {
    return { ok: false, summary: `Nie znalazłem pasującego filmu na liście (${results.length} wyników).`, data: results };
  }

  await ytPage.goto(chosen.href, { waitUntil: 'domcontentloaded', timeout: 15_000 });
  await ytPage.bringToFront();
  deps.setActivePage(ytPage);
  return {
    ok: true,
    summary: `Włączyłem film nr ${chosen.index}: ${chosen.title}${chosen.channel ? ` (${chosen.channel})` : ''}.`,
    data: chosen,
  };
}

export async function controlBrowserMedia(
  actionRaw: string,
  pages: CdpPageLike[],
): Promise<{ ok: boolean; summary: string }> {
  const action = actionRaw.toLowerCase() || 'toggle_play';
  const ordered = [...pages].sort((a, b) => {
    const aWatch = a.url().includes('youtube.com/watch') ? 1 : 0;
    const bWatch = b.url().includes('youtube.com/watch') ? 1 : 0;
    return bWatch - aWatch;
  });
  const script = `(function(act) {
    var v = document.querySelector('video');
    if (!v) return { ok: false, reason: 'no_video' };
    if (act === 'pause') { v.pause(); return { ok: true, state: 'paused' }; }
    if (act === 'play') { v.play().catch(function(){}); return { ok: true, state: 'playing' }; }
    if (act === 'mute') { v.muted = true; return { ok: true, state: 'muted' }; }
    if (act === 'unmute') { v.muted = false; return { ok: true, state: 'unmuted' }; }
    if (v.paused) { v.play().catch(function(){}); return { ok: true, state: 'playing' }; }
    v.pause(); return { ok: true, state: 'paused' };
  })(${JSON.stringify(action)})`;
  for (const p of ordered) {
    const res = await p
      .evaluate<{ ok: boolean; state?: string }>(script as unknown as () => { ok: boolean; state?: string })
      .catch((): { ok: boolean; state?: string } => ({ ok: false }));
    if (res.ok) {
      const labels: Record<string, string> = {
        paused: 'Zatrzymano wideo.',
        playing: 'Wznowiono wideo.',
        muted: 'Wyciszono wideo.',
        unmuted: 'Odciszono wideo.',
      };
      return { ok: true, summary: labels[res.state ?? ''] ?? `Wykonano ${action} na wideo.` };
    }
  }
  return { ok: false, summary: 'Nie znaleziono odtwarzacza wideo w otwartych kartach.' };
}
