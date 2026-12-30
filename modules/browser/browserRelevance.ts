import type { WebSearchResult } from '../tools/webSearch.ts';

const STOPWORDS = new Set([
  // English
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'what', 'when',
  'where', 'which', 'who', 'how', 'why', 'into', 'about', 'have', 'has', 'had', 'not', 'but',
  'can', 'will', 'would', 'should', 'could', 'you', 'your', 'our', 'their', 'its', 'all', 'any',
  // Polish
  'oraz', 'jest', 'nie', 'jak', 'dla', 'czy', 'przez', 'przy', 'nad', 'pod', 'bez', 'lub',
  'albo', 'ktory', 'ktora', 'ktore', 'tego', 'tej', 'tym', 'tych', 'sono', 'sie', 'jaki', 'jaka',
  'jakie', 'zrob', 'znajdz', 'pokaz', 'otworz', 'napisz', 'przygotuj', 'informacje', 'internecie',
]);

export function tokenizeQueryTerms(query: string): string[] {
  const normalized = query
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ');
  const tokens = normalized.split(/\s+/).filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  return [...new Set(tokens)];
}

export interface SearchRelevanceReport {
  withContentCount: number;
  relevantCount: number;
  snippetOnly: boolean;
  lowRelevance: boolean;
  warning?: string;
}

export function assessSearchRelevance(query: string, results: WebSearchResult[]): SearchRelevanceReport {
  const terms = tokenizeQueryTerms(query);
  const withContentCount = results.filter((r) => Boolean(r.content && r.content.trim().length > 0)).length;
  const snippetOnly = results.length === 0 || withContentCount === 0;

  let relevantCount = 0;
  if (terms.length === 0) {
    relevantCount = results.length;
  } else {
    const minMatches = terms.length >= 3 ? 2 : 1;
    for (const r of results) {
      const haystack = `${r.title} ${r.snippet} ${r.content ?? ''}`
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '');
      const matches = terms.filter((t) => haystack.includes(t)).length;
      if (matches >= minMatches) relevantCount += 1;
    }
  }

  const lowRelevance = results.length > 0 && relevantCount === 0;
  const warnings: string[] = [];
  if (snippetOnly) {
    warnings.push('No full page content could be fetched; results contain snippets only and are NOT verified facts.');
  }
  if (lowRelevance) {
    warnings.push('Returned search results show low relevance to the query; do not claim task verification from these results.');
  }

  return {
    withContentCount,
    relevantCount,
    snippetOnly,
    lowRelevance,
    warning: warnings.length > 0 ? warnings.join(' ') : undefined,
  };
}

export interface PageAccessBarrier {
  blocked: boolean;
  kind?: 'login_required' | 'js_required' | 'anti_bot' | 'empty';
  reason?: string;
}

const LOGIN_HOST_PATTERN = /^(accounts\.google\.com|login\.microsoftonline\.com|login\.live\.com|appleid\.apple\.com|github\.com\/login)/i;
const LOGIN_TEXT_PATTERN = /\b(sign in to continue|log in to continue|zaloguj się|please sign in|you must be logged in|authentication required)\b/i;
const JS_REQUIRED_PATTERN = /\b(enable javascript|javascript is required|please enable cookies|you need to enable javascript to run this app)\b/i;
const ANTI_BOT_PATTERN = /\b(verify you are human|checking your browser|just a moment\.\.\.|attention required! \| cloudflare|captcha|recaptcha|hcaptcha)\b/i;

export function detectPageAccessBarrier(finalUrl: string, title: string, text: string): PageAccessBarrier {
  const sample = `${title} ${text.slice(0, 1200)}`;
  let hostAndPath = '';
  try {
    const parsed = new URL(finalUrl);
    hostAndPath = `${parsed.hostname}${parsed.pathname}`.toLowerCase();
  } catch {
    hostAndPath = finalUrl.toLowerCase();
  }

  if (LOGIN_HOST_PATTERN.test(hostAndPath) || (text.length < 1500 && LOGIN_TEXT_PATTERN.test(sample))) {
    return {
      blocked: true,
      kind: 'login_required',
      reason: `Page appears to require authentication (${finalUrl}).`,
    };
  }
  if (text.length < 1500 && ANTI_BOT_PATTERN.test(sample)) {
    return {
      blocked: true,
      kind: 'anti_bot',
      reason: `Page appears to be gated by an anti-bot or CAPTCHA challenge (${finalUrl}).`,
    };
  }
  if (text.length < 800 && JS_REQUIRED_PATTERN.test(sample)) {
    return {
      blocked: true,
      kind: 'js_required',
      reason: `Page requires JavaScript execution which fetch-only browser_open_url cannot run (${finalUrl}).`,
    };
  }
  if (text.trim().length < 20) {
    return {
      blocked: true,
      kind: 'empty',
      reason: `Page returned nearly empty text content (${finalUrl}).`,
    };
  }
  return { blocked: false };
}
