import { dispatchOfflineCategories } from '../desktop/offlineCommandDispatcher.ts';
import { executeCustomInstantCommand, matchCustomInstantCommand } from '../desktop/customInstantCommands.ts';
import { executePolishInstantCommands } from '../desktop/polishInstantCommands.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { cdpBrowserAction } from './cdpBrowserActions.ts';
import { executeLiveInstantAction, parseDeterministicUrlIntent } from './liveInstantActions.ts';
import { executeLiveSystemTool } from './liveSystemTools.ts';
import { executeLiveWorkflowIntent, parseLiveWorkflowIntent } from './liveWorkflowPilot.ts';

export interface FastIntentResult {
  matched: true;
  toolName: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  spoken: string;
  errorCode?: string;
  retriableByAi?: boolean;
  attemptedAction?: string;
}

const COMPOUND_RE = /\b(i\s+(?:otwórz|zamknij|włącz|puść|znajdź|wyszukaj|przełącz|kliknij|wpisz|zatrzymaj|ustaw|podgłośnij|ścisz)|a\s+potem|następnie|później|oraz)\b/i;

const ORDINAL_MAP: Record<string, number> = {
  pierwszy: 1, '1': 1, jeden: 1,
  drugi: 2, '2': 2, dwa: 2,
  trzeci: 3, '3': 3, trzy: 3,
  czwarty: 4, '4': 4, cztery: 4,
  piąty: 5, '5': 5, pięć: 5,
};

function cleanReply(summary: string): string {
  return summary.replace(/\nWidoczne elementy:[\s\S]*$/i, '').split('\n')[0]?.trim() || 'Gotowe.';
}

const CLICK_TEXT_INTENT_RE = /^(?:wejd[źz]\s+(?:do|w)\s+(?:notatnika|notatnik|projektu|projekt|folderu|folder)?\s*|otw[óo]rz\s+(?:mi\s+)?(?:notatnik|notatnika|projekt)\s+|kliknij\s+(?:w\s+|na\s+)?)(.+)$/i;

/**
 * Wykonuje jednoznaczne, proste komendy głosowe w 0 ms bez zużycia tokenów LLM.
 * Zwraca `null` dla pytań, komend złożonych i wszystkiego, co wymaga rozumowania modelu.
 */
export async function tryExecuteFastLiveIntent(rawText: string): Promise<FastIntentResult | null> {
  // 1. Najwyższy priorytet: Własne Komendy Użytkownika (0 LLM)
  const customMatch = matchCustomInstantCommand(rawText);
  if (customMatch) {
    const run = await executeCustomInstantCommand(customMatch.command);
    return {
      matched: true,
      toolName: 'custom_instant_command',
      args: { commandId: run.commandId, commandName: run.commandName, durationMs: run.durationMs },
      ok: run.ok,
      summary: `${run.spokenReply} (${run.durationMs} ms)`,
      spoken: run.spokenReply,
    };
  }

  // 1b. Bezpośrednie wejście/kliknięcie w aktywnej karcie Chrome (np. "wejdź do notatnika Fizyka KL7", "kliknij Fizyka KL7")
  const trimmedRaw = rawText.trim().replace(/[.!?]+$/g, '').trim();
  if (trimmedRaw && trimmedRaw.length <= 90 && !COMPOUND_RE.test(trimmedRaw) && !parseDeterministicUrlIntent(rawText)) {
    const clickMatch = CLICK_TEXT_INTENT_RE.exec(trimmedRaw);
    const clickTarget = clickMatch?.[1]?.trim().replace(/^["'„”]+|["'„”]+$/g, '').trim();
    if (clickTarget && clickTarget.length >= 2 && !/^(?:notatnik|notatnika|chrome|przegl[ąa]dark[ęea]|stron[ęea]|kart[ęea])$/i.test(clickTarget)) {
      const res = await cdpBrowserAction('browser_click_text', { text: clickTarget });
      if (res.ok) {
        const spoken = `Gotowe, otworzyłem ${clickTarget}.`;
        return { matched: true, toolName: 'browser_click_text', args: { text: clickTarget }, ok: true, summary: res.summary, spoken };
      }
      // Nie udało się kliknąć deterministycznie — przepuść dalej do liveToolBrain (browser_read_page / visual_click)
      return null;
    }
  }

  // 1c. Dispatcher kategorii offline 1–10 (0 LLM: NEXUS, utility, schowek, pliki, Chrome CDP, okna, pulpity, system, status, media)
  const extRes = await dispatchOfflineCategories(rawText);
  if (extRes) {
    return {
      matched: true,
      toolName: extRes.ok ? extRes.action : extRes.attemptedAction,
      args: { durationMs: extRes.durationMs },
      ok: extRes.ok,
      summary: extRes.reply,
      spoken: extRes.reply,
      ...(!extRes.ok ? {
        errorCode: extRes.errorCode,
        retriableByAi: extRes.retriableByAi,
        attemptedAction: extRes.attemptedAction,
      } : {}),
    };
  }

  // 2. Wbudowane Polskie Instant Commands (multi-komendy, Windows Direct Control + CDP, 0 LLM)
  const polishRes = await executePolishInstantCommands(rawText);
  if (polishRes) {
    return {
      matched: true,
      toolName: 'polish_instant_command',
      args: { actions: polishRes.actions, durationMs: polishRes.durationMs },
      ok: polishRes.ok,
      summary: polishRes.summary,
      spoken: polishRes.spoken,
      ...(polishRes.errorCode ? {
        errorCode: polishRes.errorCode,
        retriableByAi: polishRes.retriableByAi,
        attemptedAction: polishRes.attemptedAction,
      } : {}),
    };
  }

  const text = rawText.trim().replace(/[.!?]+$/g, '').trim();
  if (!text || text.length > 90 || COMPOUND_RE.test(text)) return null;
  const low = text.toLowerCase();

  const runCdp = async (toolName: string, args: Record<string, unknown>): Promise<FastIntentResult> => {
    const res = await cdpBrowserAction(toolName, args);
    return { matched: true, toolName, args, ok: res.ok, summary: res.summary, spoken: cleanReply(res.summary) };
  };
  const runSys = (toolName: string, args: Record<string, unknown>): FastIntentResult => {
    const res = executeLiveSystemTool(toolName, args);
    return { matched: true, toolName, args, ok: res.ok, summary: res.summary, spoken: cleanReply(res.summary) };
  };

  // --- Odtwarzacz wideo ---
  if (/^(?:zatrzymaj|spauzuj|pauza)(?:\s+(?:film|wideo|muzykę|to))?$/i.test(low)) {
    return runCdp('browser_media_control', { action: 'pause' });
  }
  if (/^(?:wznów|puść|odtwórz|odtwarzaj|graj)(?:\s+(?:film|wideo|dalej|to))?$/i.test(low)) {
    return runCdp('browser_media_control', { action: 'play' });
  }
  if (/^wycisz\s+(?:film|wideo)$/i.test(low)) return runCdp('browser_media_control', { action: 'mute' });
  if (/^odcisz\s+(?:film|wideo)$/i.test(low)) return runCdp('browser_media_control', { action: 'unmute' });

  // --- Wybór filmu z ostatniej listy YouTube ("włącz drugi film") ---
  const ytPick = low.match(/^(?:włącz|otwórz|puść|wybierz)\s+(?:ten\s+)?(pierwszy|drugi|trzeci|czwarty|piąty|[1-5])(?:\s+(?:film|wynik))?$/i);
  if (ytPick) {
    const idx = ORDINAL_MAP[ytPick[1].toLowerCase()];
    if (idx) return runCdp('browser_select_youtube_result', { index: idx });
  }

  // --- Przeglądarka (zamykanie, nawigacja, scroll) ---
  if (/^(?:dobra\s*,?\s*)?(?:teraz\s+)?zamknij\s+(?:tę\s+|tą\s+|aktywną\s+)?kartę$/i.test(low)) {
    return runCdp('browser_close_tab', {});
  }
  if (/^(?:dobra\s*,?\s*)?(?:teraz\s+)?zamknij\s+(?:całą\s+)?(?:przeglądarkę(?:\s+chrome)?|chrome)$/i.test(low)) {
    return runCdp('browser_close_window', {});
  }
  if (/^(?:cofnij|wróć(?:\s+na\s+poprzednią\s+stronę)?)$/i.test(low)) {
    return runCdp('browser_go_back', {});
  }
  if (/^(?:odśwież|przeładuj)(?:\s+(?:stronę|kartę))?$/i.test(low)) {
    return runCdp('browser_reload', {});
  }
  if (/^(?:przewiń|zjedź)\s+(?:w\s+)?dół$/i.test(low)) return runCdp('browser_scroll', { direction: 'down' });
  if (/^(?:przewiń|jedź)\s+(?:w\s+)?górę$/i.test(low)) return runCdp('browser_scroll', { direction: 'up' });

  // --- Deterministyczne otwieranie stron WWW (0 ms, bez LLM) ---
  const urlIntent = parseDeterministicUrlIntent(rawText);
  if (urlIntent) {
    const res = await cdpBrowserAction('browser_open_url', { url: urlIntent.url });
    const spoken = res.ok ? `Otworzyłem ${urlIntent.displayName}.` : cleanReply(res.summary);
    return { matched: true, toolName: 'browser_open_url', args: { url: urlIntent.url }, ok: res.ok, summary: res.summary, spoken };
  }

  // --- Głosowy pilot do Workflows (0 ms, odporny na 429) ---
  const wfIntent = parseLiveWorkflowIntent(rawText);
  if (wfIntent) {
    const res = await executeLiveWorkflowIntent(getDatabase(), wfIntent);
    return {
      matched: true,
      toolName: wfIntent.kind === 'list' ? 'workflow_list' : 'workflow_run',
      args: wfIntent.kind === 'run' ? { workflowQuery: wfIntent.workflowQuery, topic: wfIntent.topic } : {},
      ok: res.ok,
      summary: res.summary,
      spoken: res.spokenReply,
    };
  }

  // --- Szybkie otwieranie popularnych aplikacji ---
  if (/^otwórz\s+(?:mi\s+)?(?:notatnik|notepad|kalkulator|calc)$/i.test(low)) {
    const app = /kalk|calc/i.test(low) ? 'calc' : 'notepad';
    const res = executeLiveInstantAction({ action: 'open_app', app });
    return { matched: true, toolName: 'desktop_open_app', args: { app }, ok: res.ok, summary: res.summary, spoken: res.summary };
  }

  // --- Głośność systemowa ---
  const volSet = low.match(/^(?:ustaw\s+)?głośność\s+(?:na\s+)?(\d{1,3})\s*%?$/i);
  if (volSet) return runSys('system_volume', { action: 'set', level: Number(volSet[1]) });
  if (/^(?:zrób\s+)?głośniej|podgłośnij(?:\s+komputer)?$/i.test(low)) return runSys('system_volume', { action: 'up', steps: 5 });
  if (/^(?:zrób\s+)?ciszej|ścisz(?:\s+komputer)?$/i.test(low)) return runSys('system_volume', { action: 'down', steps: 5 });
  if (/^(?:wycisz|odcisz)\s+(?:komputer|dźwięk|system)$/i.test(low)) return runSys('system_volume', { action: 'mute' });

  // --- Układ okien ---
  if (/^(?:zminimalizuj|minimalizuj)(?:\s+(?:to\s+)?okno)?$/i.test(low)) return runSys('system_window_layout', { op: 'minimize' });
  if (/^(?:zmaksymalizuj|maksymalizuj|powiększ)(?:\s+(?:to\s+)?okno)?$/i.test(low)) return runSys('system_window_layout', { op: 'maximize' });
  if (/^(?:przypnij|przesuń|podziel)\s+(?:okno\s+)?(?:w\s+|na\s+)?lew[oą]$/i.test(low)) return runSys('system_window_layout', { op: 'snap_left' });
  if (/^(?:przypnij|przesuń|podziel)\s+(?:okno\s+)?(?:w\s+|na\s+)?praw[oą]$/i.test(low)) return runSys('system_window_layout', { op: 'snap_right' });

  // --- Status PC ---
  if (/^(?:ile\s+mam\s+baterii|status\s+komputera|stan\s+baterii|sprawdź\s+(?:baterię|ram|komputer))$/i.test(low)) {
    return runSys('system_status', {});
  }

  return null;
}
