import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { cdpBrowserAction } from '../nexus-live/cdpBrowserActions.ts';
import { parseDeterministicUrlIntent } from '../nexus-live/liveInstantActions.ts';
import { restartAppGracefully, stripPolishAppInflection } from './appActionGrammar.ts';
import { isRetriableOfflineError } from './offlineActionResult.ts';
import { launchAppFast } from './startupAppIndex.ts';
import { closeWindowGracefullyFast, focusWindowFast, minimizeWindowFast } from './windowsDirectControl.ts';

export type PolishActionKind = 'open' | 'close' | 'focus' | 'minimize' | 'restart';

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
  errorCode?: string;
  retriableByAi?: boolean;
  attemptedAction?: string;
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
  { kind: 'restart', re: /^(?:zrestartuj|restartuj|restart)\s+(?:mi\s+|proszę\s+|prosze\s+)?(.+)$/i },
  { kind: 'open', re: /^(?:otworz|otwórz|uruchom|odpal|włącz|wlacz)\s+(?:mi\s+|proszę\s+|prosze\s+)?(.+)$/i },
  { kind: 'close', re: /^(?:zamknij|wylacz|wyłącz)\s+(?:mi\s+|proszę\s+|prosze\s+)?(.+)$/i },
  { kind: 'focus', re: /^(?:przelacz|przełącz|pokaz|pokaż|przejdz|przejdź)\s+(?:na|do)\s+(.+)$/i },
  { kind: 'minimize', re: /^(?:zminimalizuj|minimalizuj|schowaj)\s+(.+)$/i },
];

const IGNORE_OPEN_TARGETS = /\b(pierwszy|drugi|trzeci|czwarty|piąty|film|wynik|kartę|karte|stronę|strone|wideo|muzykę|muzyke)\b/i;

const CLOSE_TAB_TARGET_RE = /^(?:tę|tą|aktywną|aktywna|bieżącą|biezaca)?\s*(?:kartę|karte|karta)$/i;
const CLOSE_BROWSER_TARGET_RE = /^(?:całą|cala|tę|tą)?\s*(?:przeglądarkę|przegladarke|przeglądarka|przegladarka|chrome|google\s+chrome)$/i;

const APP_TARGET_ALIASES: Record<string, string> = {
  przegladarka: 'chrome',
  przegladarke: 'chrome',
  'google chrome': 'chrome',
  notatnik: 'notepad',
  notatnika: 'notepad',
  obsidiana: 'obsidian',
  'vs code': 'code',
  'visual studio code': 'code',
  vscode: 'code',
  vsc: 'code',
  davinci: 'davinci resolve',
  resolve: 'davinci resolve',
};

function normalizeTargetAlias(target: string): string {
  const key = target
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .trim();
  if (APP_TARGET_ALIASES[key]) return APP_TARGET_ALIASES[key];
  return stripPolishAppInflection(target);
}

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
  let lastErrorCode: string | undefined;
  let lastAttemptedAction: string | undefined;

  for (const action of actions) {
    lastAttemptedAction = `${action.kind}:${action.target}`;
    if (action.kind === 'open' && action.url) {
      const res = await cdpBrowserAction('browser_open_url', { url: action.url });
      if (!res.ok) { allOk = false; lastErrorCode = 'ACTION_FAILED'; summaries.push(`Błąd: ${res.summary}`); }
      else summaries.push('Gotowe.');
      continue;
    }

    if (action.kind === 'close' && CLOSE_TAB_TARGET_RE.test(action.target.trim())) {
      const res = await cdpBrowserAction('browser_close_tab', {});
      if (!res.ok) { allOk = false; lastErrorCode = 'ACTION_FAILED'; summaries.push(`Błąd: ${res.summary}`); }
      else summaries.push('Gotowe.');
      continue;
    }

    if (action.kind === 'close' && CLOSE_BROWSER_TARGET_RE.test(action.target.trim())) {
      const res = await cdpBrowserAction('browser_close_window', {});
      if (!res.ok) { allOk = false; lastErrorCode = 'ACTION_FAILED'; summaries.push(`Błąd: ${res.summary}`); }
      else summaries.push('Gotowe.');
      continue;
    }

    if (isCloud) {
      allOk = false;
      lastErrorCode = 'CLOUD_UNAVAILABLE';
      summaries.push(`Błąd: akcja „${action.target}” jest niedostępna w trybie chmurowym.`);
      continue;
    }

    const resolvedTarget = normalizeTargetAlias(action.target);
    if (action.kind === 'open') {
      const res = launchAppFast(resolvedTarget);
      if (!res.ok) { allOk = false; lastErrorCode = res.error ?? 'APP_NOT_FOUND'; summaries.push(res.summary); }
      else summaries.push('Gotowe.');
    } else if (action.kind === 'restart') {
      const res = await restartAppGracefully(resolvedTarget);
      if (!res.ok) { allOk = false; lastErrorCode = res.errorCode; summaries.push(res.reply); }
      else summaries.push('Gotowe.');
    } else if (action.kind === 'close') {
      const res = closeWindowGracefullyFast(resolvedTarget);
      if (!res.ok) { allOk = false; lastErrorCode = res.errorCode ?? res.error; summaries.push(res.summary); }
      else summaries.push('Gotowe.');
    } else if (action.kind === 'focus') {
      const res = focusWindowFast(resolvedTarget);
      if (!res.ok) { allOk = false; lastErrorCode = res.errorCode ?? res.error; summaries.push(res.summary); }
      else summaries.push('Gotowe.');
    } else if (action.kind === 'minimize') {
      const res = minimizeWindowFast(resolvedTarget);
      if (!res.ok) { allOk = false; lastErrorCode = res.errorCode ?? res.error; summaries.push(res.summary); }
      else summaries.push('Gotowe.');
    }
  }

  const text = allOk ? 'Gotowe.' : summaries.filter((s) => s !== 'Gotowe.').join(' ');
  const errorCode = allOk ? undefined : (lastErrorCode ?? 'ACTION_FAILED');
  return {
    matched: true,
    actions,
    ok: allOk,
    summary: text,
    spoken: text,
    durationMs: Math.round(performance.now() - started),
    ...(errorCode ? {
      errorCode,
      retriableByAi: isRetriableOfflineError(errorCode, errorCode === 'WINDOW_NOT_FOUND' || errorCode === 'APP_NOT_FOUND'),
      attemptedAction: lastAttemptedAction,
    } : {}),
  };
}
