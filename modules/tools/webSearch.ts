import { fetchWithRetry } from '../../shared/providers/apiRetry.ts';
import { fetchPublicPageResponse } from '../browser/ssrfGuard.ts';

export interface WebSearchResult {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  content?: string;
}

const SEARCH_URL = 'https://www.bing.com/search';
const decodeHtml = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const textOnly = (s: string) => decodeHtml(s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());

function resultUrl(href: string): string | null {
  try {
    const url = new URL(decodeHtml(href), SEARCH_URL);
    const encoded = url.searchParams.get('u');
    if (url.hostname.endsWith('bing.com') && encoded?.startsWith('a1')) {
      const target = Buffer.from(encoded.slice(2), 'base64url').toString('utf8');
      const decoded = new URL(target);
      return decoded.protocol === 'https:' || decoded.protocol === 'http:' ? decoded.href : null;
    }
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch { return null; }
}

const AMBIGUOUS_TECH_RE = /\b(rust|go|swift|python|c\+\+|cpp|java|kotlin|zig|elixir|scala|julia|ruby|perl|crystal|dart|typescript|javascript)\b/i;
const HAS_CATEGORY_RE = /\b(programming|language|język|programowania|game|gra|survival|compiler|kompilator|framework|library|biblioteka|performance|wydajność)\b/i;

export function disambiguateSearchQuery(rawQuery: string): string {
  const q = rawQuery.trim();
  if (!q) return q;
  if (/\b(?:vs\.?|versus|porównanie|czy)\b/i.test(q) && AMBIGUOUS_TECH_RE.test(q) && !HAS_CATEGORY_RE.test(q)) {
    return `${q} programming language`;
  }
  return q;
}

export async function searchWeb(query: string, fetcher: typeof fetch = fetch): Promise<WebSearchResult[]> {
  const q = disambiguateSearchQuery(query);
  if (!q) throw new Error('Web search requires a non-empty query.');
  const response = await fetchWithRetry(`${SEARCH_URL}?q=${encodeURIComponent(q)}`, {
    headers: { 'User-Agent': 'NEXUS/1.0 (web research)' },
  }, { idempotent: true, maxRetries: 1, timeoutMs: 12_000, defaultBackoffMs: 400, module: 'web-search', provider: 'bing', fetcher });
  if (!response.ok) throw new Error(`Web search provider returned HTTP ${response.status}.`);
  const html = await response.text();
  const results: WebSearchResult[] = [];
  const blocks = html.match(/<li[^>]*class="b_algo"[^>]*>[\s\S]*?(?=<li[^>]*class="b_algo"|<\/ol>|$)/gi) ?? [];
  for (const block of blocks) {
    const anchor = block.match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!anchor) continue;
    const url = resultUrl(anchor[1]);
    if (!url) continue;
    const snippet = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    results.push({ title: textOnly(anchor[2]), url, domain: new URL(url).hostname, snippet: snippet ? textOnly(snippet[1]) : '' });
    if (results.length >= 8) break;
  }
  if (!results.length) throw new Error('Web search returned no parseable results.');
  for (const result of results.slice(0, 5)) {
    try {
      const { response: page, finalUrl: resolvedHref, redirectStopped } = await fetchPublicPageResponse(result.url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NEXUS source reader)' },
        timeoutMs: 8_000,
        followRedirects: true,
        fetcher,
        module: 'web-search-page',
      });
      if (redirectStopped) continue;
      if (!page.ok) {
        if (page.status === 403) {
          const denied = new URL(resolvedHref || result.url);
          console.warn('[web-search-page-denied]', { status: 403, domain: denied.hostname, path: denied.pathname, requestHasAuthorization: false });
        }
        continue;
      }
      if (!/^text\/html/i.test(page.headers.get('content-type') ?? '')) continue;
      const finalUrl = new URL(resolvedHref || page.url || result.url);
      if (!['http:', 'https:'].includes(finalUrl.protocol)) continue;
      const body = await page.text();
      result.content = textOnly(body.replace(/<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')).slice(0, 3500);
      result.url = finalUrl.href;
      result.domain = finalUrl.hostname;
    } catch { /* search result remains explicitly a snippet only */ }
  }
  return results;
}

export function formatSearchResults(results: WebSearchResult[]): string {
  return results.map((r, i) => `${i + 1}. ${r.title}\n   URL: ${r.url}\n   Domain: ${r.domain}\n   Search snippet: ${r.snippet || '(none)'}\n   Retrieved page text: ${r.content || '(page content unavailable; snippet alone is not confirmation)'}`).join('\n\n');
}
