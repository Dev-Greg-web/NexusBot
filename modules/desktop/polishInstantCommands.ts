import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { cdpBrowserAction } from '../nexus-live/cdpBrowserActions.ts';
import { parseDeterministicUrlIntent } from '../nexus-live/liveInstantActions.ts';
import { launchAppFast } from './startupAppIndex.ts';
import { closeWindowGracefullyFast, focusWindowFast, minimizeWindowFast } from './windowsDirectControl.ts';

export type PolishActionKind = 'open' | 'close' | 'focus' | 'minimize';

export interface ParsedPolishAction {
  kind: PolishActionKind;
  target: string;
  url?: string;
  displayName?: string;
}

export interface PolishCommandExecutionResult {
  matched: boolean;
  actions: ParsedPolishAction[];
  ok: boolean;
  summary: string;
  spoken: string;
  durationMs: number;
}

const KNOWN_SITE_MAP: Record<string, { url: string; display: string }> = {
  notebooklm: { url: 'https://notebooklm.google.com', display: 'NotebookLM' },
  'notebook lm': { url: 'https://notebooklm.google.com', display: 'NotebookLM' },
  youtube: { url: 'https://www.youtube.com', display: 'YouTube' },
  yt: { url: 'https://www.youtube.com', display: 'YouTube' },
  gmail: { url: 'https://mail.google.com', display: 'Gmail' },
  github: { url: 'https://github.com', display: 'GitHub' },
  chatgpt: { url: 'https://chatgpt.com', display: 'ChatGPT' },
  gemini: { url: 'https://gemini.google.com', display: 'Gemini' },
  claude: { url: 'https://claude.ai', display: 'Claude' },
  spotify: { url: 'https://open.spotify.com', display: 'Spotify' },
  google: { url: 'https://www.google.com', display: 'Google' },
};

const VERB_PATTERNS: Array<{ kind: PolishActionKind; re: RegExp }> = [
  { kind: 'open', re: /^(?:otworz|otwórz|uruchom|odpal|włącz|wlacz)\s+(?:mi\s+|proszę\s+|prosze\s+)?(.+)$/i },
  { kind: 'close', re: /^(?:zamknij|wylacz|wyłącz)\s+(?:mi\s+|proszę\s+|prosze\s+)?(.+)$/i },
  { kind: 'focus', re: /^(?:przelacz|przełącz|pokaz|pokaż|przejdz|przejdź)\s+(?:na|do)\s+(.+)$/i },
  { kind: 'minimize', re: /^(?:zminimalizuj|minimalizuj|schowaj)\s+(.+)$/i },
];

const IGNORE_OPEN_TARGETS = /\b(pierwszy|drugi|trzeci|czwarty|piąty|film|wynik|kartę|karte|stronę|strone|wideo|muzykę|muzyke)\b/i;

function splitTargets(raw: string): string[] {
  return raw
    .split(/\s*(?:,|\boraz\b|\bi\b)\s*/i)
    .map((s) => s.trim().replace(/^(?:aplikację|aplikacje|program|okno|stronę|strone)\s+/i, '').trim())
    .filter((s) => s.length >= 2);
}

function resolveSiteTarget(target: string): { url: string; display: string } | null {
  const low = target.toLowerCase().trim();
  if (KNOWN_SITE_MAP[low]) return KNOWN_SITE_MAP[low];
  const det = parseDeterministicUrlIntent(`otwórz ${target}`);
  if (det) return { url: det.url, display: det.displayName };
  return null;
}

/**
 * Deterministyczny parser polskich poleceń typu:
 * - "Otwórz NotebookLM, YouTube i Obsidian"
 * - "Zamknij VS Code i Antigravity"
 * - "Przełącz na Chrome" / "Zminimalizuj Discord"
 * - "Otwórz NotebookLM, zamknij VS Code"
 */
export function parsePolishInstantCommands(rawText: string): ParsedPolishAction[] {
  const cleaned = rawText.trim().replace(/[.!?]+$/g, '').trim();
  if (!cleaned || cleaned.length > 220) return [];

  const clauses = cleaned
    .split(/\s*(?:\ba\s+potem\b|\bnastępnie\b|\bnastepnie\b|\bpóźniej\b|\bpozniej\b|;|\s*,\s*(?=(?:otwórz|otworz|uruchom|odpal|zamknij|wyłącz|wylacz|przełącz|przelacz|pokaż|pokaz|zminimalizuj|minimalizuj)\b))/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const actions: ParsedPolishAction[] = [];

  for (const clause of clauses) {
    let matchedVerb: { kind: PolishActionKind; rest: string } | null = null;
    for (const vp of VERB_PATTERNS) {
      const m = vp.re.exec(clause);
      if (m && m[1]) {
        matchedVerb = { kind: vp.kind, rest: m[1].trim() };
        break;
      }
    }
    if (!matchedVerb) return [];

    const targets = splitTargets(matchedVerb.rest);
    if (targets.length === 0) return [];

    for (const target of targets) {
      if (matchedVerb.kind === 'open' && IGNORE_OPEN_TARGETS.test(target)) return [];
      if (matchedVerb.kind === 'close' && /^(?:tę|tą|aktywną|aktywna|całą|cala)\s+(?:kartę|karte|przeglądarkę|przegladarke)$/i.test(target)) {
        return [];
      }
      const site = matchedVerb.kind === 'open' ? resolveSiteTarget(target) : null;
      actions.push({
        kind: matchedVerb.kind,
        target,
        ...(site ? { url: site.url, displayName: site.display } : {}),
      });
    }
  }

  return actions;
}

export async function executePolishInstantCommands(rawText: string): Promise<PolishCommandExecutionResult | null> {
  const actions = parsePolishInstantCommands(rawText);
  if (actions.length === 0) return null;

  const started = performance.now();
  const isCloud = getRuntimeConfig().isCloud;
  const summaries: string[] = [];
  let allOk = true;

  for (const action of actions) {
    if (action.kind === 'open' && action.url) {
      const res = await cdpBrowserAction('browser_open_url', { url: action.url });
      if (!res.ok) allOk = false;
      summaries.push(res.ok ? `Otwarto ${action.displayName ?? action.target}.` : res.summary);
      continue;
    }

    if (isCloud) {
      allOk = false;
      summaries.push(`Akcja „${action.target}” jest niedostępna w trybie chmurowym.`);
      continue;
    }

    if (action.kind === 'open') {
      const res = launchAppFast(action.target);
      if (!res.ok) allOk = false;
      summaries.push(res.summary);
    } else if (action.kind === 'close') {
      const res = closeWindowGracefullyFast(action.target);
      if (!res.ok) allOk = false;
      summaries.push(res.summary);
    } else if (action.kind === 'focus') {
      const res = focusWindowFast(action.target);
      if (!res.ok) allOk = false;
      summaries.push(res.summary);
    } else if (action.kind === 'minimize') {
      const res = minimizeWindowFast(action.target);
      if (!res.ok) allOk = false;
      summaries.push(res.summary);
    }
  }

  const text = summaries.join(' ');
  return {
    matched: true,
    actions,
    ok: allOk,
    summary: text,
    spoken: text,
    durationMs: Math.round(performance.now() - started),
  };
}
