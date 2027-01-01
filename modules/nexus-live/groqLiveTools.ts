import { killSwitch } from '../../shared/security/killSwitch.ts';
import { taskResourceCoordinator } from '../tasks/taskResourceCoordinator.ts';
import { cdpBrowserAction } from './cdpBrowserActions.ts';
import { analyzeScreenFree, analyzeUnderCursor, visualClickFree } from './freeVisionTool.ts';
import { executeLiveInstantAction } from './liveInstantActions.ts';
import { updateLiveContextFromTool } from './liveContextState.ts';
import { executeLiveSystemTool } from './liveSystemTools.ts';
import { handoffLiveToOrchestrator } from './liveOrchestratorHandoff.ts';
import { cancelOrchestratorTasks } from './liveCancelTasks.ts';
import type { LiveSessionManager } from './liveSessionManager.ts';
import { editReel } from './reelsEditorService.ts';

export const LIVE_GROQ_TOOLS = [
  { type: 'function', function: { name: 'browser_list_tabs', description: 'Lista otwartych kart Chrome.', parameters: { type: 'object', properties: {} } } },
  {
    type: 'function',
    function: {
      name: 'browser_open_url',
      description: 'Otwiera URL w Chrome (lub przełącza na istniejącą kartę z tą domeną).',
      parameters: { type: 'object', properties: { url: { type: 'string', description: 'Pełny adres http:// lub https://' } }, required: ['url'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_switch_tab',
      description: 'Przełącza na kartę pasującą do tytułu lub URL.',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    },
  },
  { type: 'function', function: { name: 'browser_read_page', description: 'Odczytuje nagłówki, przyciski i linki z aktywnej karty.', parameters: { type: 'object', properties: {} } } },
  {
    type: 'function',
    function: {
      name: 'browser_click_text',
      description: 'Klika element z podanym tekstem na otwartej karcie Chrome.',
      parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_type',
      description: 'Wpisuje tekst na aktywnej karcie przeglądarki.',
      parameters: { type: 'object', properties: { text: { type: 'string' }, submit: { type: 'boolean' } }, required: ['text'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_search_youtube',
      description: 'Wyszukuje filmy na YouTube i zwraca listę top 5 (domyślnie playFirst: false, chyba że użytkownik wprost każe puścić pierwszy wynik).',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Poprawna fraza do wyszukania na YouTube (popraw fonetyczne błędy STT, np. "oklot" -> "Claude")' },
          playFirst: { type: 'boolean', description: 'true tylko gdy użytkownik wprost prosi o odtworzenie pierwszego wyniku' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_select_youtube_result',
      description: 'Włącza konkretny film z ostatniej listy wyników YouTube po numerze (1..5) lub fragmencie tytułu/kanału.',
      parameters: {
        type: 'object',
        properties: {
          index: { type: 'number', description: 'Numer filmu na liście (1-5)' },
          query: { type: 'string', description: 'Fragment tytułu lub nazwy kanału' },
        },
      },
    },
  },
  { type: 'function', function: { name: 'browser_go_back', description: 'Cofa aktywną kartę przeglądarki.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'browser_close_tab', description: 'Zamyka aktywną kartę przeglądarki.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'browser_close_window', description: 'Zamyka całą przeglądarkę Chrome (weryfikuje zamknięcie, zamiast ALT+F4).', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'browser_reload', description: 'Odświeża aktywną kartę.', parameters: { type: 'object', properties: {} } } },
  {
    type: 'function',
    function: {
      name: 'browser_media_control',
      description: 'Steruje odtwarzaczem wideo/audio w karcie (pause, play, toggle_play, mute, unmute).',
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['pause', 'play', 'toggle_play', 'mute', 'unmute'] } }, required: ['action'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_scroll',
      description: 'Przewija stronę w górę lub w dół.',
      parameters: { type: 'object', properties: { direction: { type: 'string', enum: ['up', 'down'] } }, required: ['direction'] },
    },
  },
  { type: 'function', function: { name: 'fs_mkdir', description: 'Tworzy folder w dozwolonym katalogu użytkownika.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } },
  { type: 'function', function: { name: 'fs_write_file', description: 'Zapisuje plik tekstowy w dozwolonym katalogu.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } } },
  { type: 'function', function: { name: 'fs_list_dir', description: 'Wyświetla zawartość folderu.', parameters: { type: 'object', properties: { path: { type: 'string' } } } } },
  { type: 'function', function: { name: 'desktop_open_app', description: 'Uruchamia lokalną aplikację (chrome, notepad, calc, vscode, DaVinci Resolve itd.).', parameters: { type: 'object', properties: { app: { type: 'string' } }, required: ['app'] } } },
  { type: 'function', function: { name: 'desktop_close_app', description: 'Zamyka lokalną aplikację Windows po nazwie.', parameters: { type: 'object', properties: { app: { type: 'string' } }, required: ['app'] } } },
  { type: 'function', function: { name: 'desktop_focus_window', description: 'Aktywuje okno pulpitu po fragmencie tytułu.', parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } } },
  { type: 'function', function: { name: 'desktop_click_text', description: 'Klika element UI pulpitu (UIAutomation).', parameters: { type: 'object', properties: { text: { type: 'string' }, window: { type: 'string' } }, required: ['text'] } } },
  { type: 'function', function: { name: 'desktop_press_keys', description: 'Naciska skrót klawiszowy (ENTER, TAB, ESC, CTRL+T, CTRL+L, ALT+TAB).', parameters: { type: 'object', properties: { keys: { type: 'string' } }, required: ['keys'] } } },
  { type: 'function', function: { name: 'see_screen', description: 'Opisuje zawartość monitora ze zrzutu ekranu.', parameters: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] } } },
  { type: 'function', function: { name: 'see_under_cursor', description: 'Opisuje element dokładnie pod kursorem myszki.', parameters: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] } } },
  {
    type: 'function',
    function: {
      name: 'desktop_mouse_at_cursor',
      description: 'Akcja myszką w bieżącej pozycji kursora.',
      parameters: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: ['left_click', 'right_click', 'double_click', 'drag', 'scroll'] },
          dx: { type: 'number' }, dy: { type: 'number' }, delta: { type: 'number' },
        },
        required: ['op'],
      },
    },
  },
  { type: 'function', function: { name: 'visual_click', description: 'Wizyjnie odnajduje i klika ikonę/element bez tekstu.', parameters: { type: 'object', properties: { target: { type: 'string' } }, required: ['target'] } } },
  {
    type: 'function',
    function: {
      name: 'edit_reel',
      description: 'Montuje rolkę/Shorts pod DaVinci Resolve z folderu klipów.',
      parameters: {
        type: 'object',
        properties: {
          folderPath: { type: 'string' },
          targetDurationSec: { type: 'number' },
          renderPreview: { type: 'boolean' },
          captionStyle: { type: 'string', enum: ['hormozi', 'minimal', 'tech'] },
          renderCaptionsOverlay: { type: 'boolean' },
          language: { type: 'string', enum: ['auto', 'pl', 'en'] },
        },
        required: ['folderPath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delegate_visual_task',
      description: 'Przekazuje złożone wielokrokowe zadanie ekranowe do Orchestratora.',
      parameters: { type: 'object', properties: { instruction: { type: 'string' } }, required: ['instruction'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cancel_orchestrator_tasks',
      description: 'Natychmiast przerywa bieżący TTS i anuluje aktywne/oczekujące zadania z tej sesji w Orchestratorze i taskWorker.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'system_volume',
      description: 'Steruje głośnością systemową Windows (up, down, mute, toggle_mute, set).',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['up', 'down', 'mute', 'toggle_mute', 'set'] },
          level: { type: 'number', description: 'Poziom głośności 0-100 dla action=set' },
          steps: { type: 'number', description: 'Liczba kroków dla up/down' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'system_window_layout',
      description: 'Układa aktywne okno lub listuje otwarte okna (list_windows, minimize, maximize, restore, snap_left, snap_right).',
      parameters: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: ['list_windows', 'minimize', 'maximize', 'restore', 'snap_left', 'snap_right'] },
        },
        required: ['op'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'system_clipboard',
      description: 'Czyta lub zapisuje schowek systemowy Windows.',
      parameters: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: ['read', 'write'] },
          text: { type: 'string', description: 'Tekst do zapisania dla op=write' },
        },
        required: ['op'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'system_status',
      description: 'Zwraca stan baterii, CPU, RAM i wolnego miejsca na dyskach.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_fill_credentials',
      description: 'Wypełnia formularz logowania na aktywnej stronie HTTPS (login, password, submit).',
      parameters: {
        type: 'object',
        properties: {
          login: { type: 'string' },
          password: { type: 'string' },
          submit: { type: 'boolean' },
        },
      },
    },
  },
] as const;

export function selectLiveToolsForUtterance(utterance: string) {
  const low = utterance.toLowerCase();
  const wantsReel = /rolk|monta|montuj|shorts|klip|davinci/i.test(low);
  const wantsVision = /ekran|widzisz|kursor|mysz|tutaj|obraz|wykres|błąd|ikon/i.test(low);
  const wantsFs = /plik|folder|katalog|zapisz|pulpit|dokument|pobran/i.test(low);
  const wantsLogin = /zaloguj|login|hasł|logowan|konto/i.test(low);
  return LIVE_GROQ_TOOLS.filter((t) => {
    const n = t.function.name;
    if (n === 'edit_reel') return wantsReel;
    if (n === 'see_screen' || n === 'see_under_cursor' || n === 'visual_click') return wantsVision;
    if (n.startsWith('fs_')) return wantsFs;
    if (n === 'browser_fill_credentials') return wantsLogin;
    return true;
  });
}

const PHYSICAL_DESKTOP_TOOLS = new Set([
  'desktop_click_text', 'desktop_press_keys', 'desktop_mouse_at_cursor', 'visual_click',
]);

const FAST_TERMINAL_TOOLS = new Set([
  'browser_switch_tab', 'browser_close_tab', 'browser_close_window',
  'browser_go_back', 'browser_reload', 'browser_scroll', 'browser_media_control',
  'browser_select_youtube_result', 'browser_search_youtube', 'browser_click_text', 'browser_type',
  'desktop_open_app', 'desktop_close_app', 'desktop_focus_window', 'desktop_press_keys',
  'desktop_mouse_at_cursor', 'fs_mkdir', 'fs_write_file', 'delegate_visual_task', 'cancel_orchestrator_tasks',
  'system_volume', 'system_window_layout', 'system_status', 'browser_fill_credentials',
]);

const COMPOUND_INTENT_RE = /\b(i\s+(?:otwórz|wejdź|przejdź|zamknij|włącz|puść|znajdź|wyszukaj|przełącz|kliknij|wpisz|zatrzymaj|zaloguj|sprawdź|przeczytaj|zrób|ustaw)|a\s+potem|następnie|później|oraz)\b/i;

export function canShortCircuitSpokenReply(
  executedNames: string[],
  allOk: boolean,
  lastUserText: string,
  step: number,
): boolean {
  if (!allOk || executedNames.length === 0) return false;
  if (!executedNames.every((n) => FAST_TERMINAL_TOOLS.has(n))) return false;
  // Jeśli użytkownik wydał komendę dwukrokową, a w kroku 0 wykonało się tylko 1 narzędzie, pozwól na krok 1!
  if (step === 0 && executedNames.length === 1 && COMPOUND_INTENT_RE.test(lastUserText)) return false;
  return true;
}

export function formatFastToolReply(name: string, summary: string, data?: unknown): string {
  if (name === 'browser_search_youtube' && Array.isArray(data) && data.length > 0) {
    const items = data as Array<{ index?: number; title?: string }>;
    const top = items.slice(0, 3).map((it, i) => `${it.index ?? i + 1}: ${it.title ?? ''}`).join('; ');
    return `Znalazłem filmy na YouTube. ${top}. Powiedz numer lub tytuł, który włączyć.`;
  }
  const clean = summary.replace(/\nWidoczne elementy:[\s\S]*$/i, '').split('\n')[0]?.trim() || 'Gotowe.';
  const cleanReply = clean.replace(/https?:\/\/\S+/gi, '').replace(/:\s*$/, '').replace(/\s{2,}/g, ' ').trim();
  return cleanReply ? `${cleanReply}.`.replace(/\.\.$/, '.') : 'Gotowe.';
}

export async function executeLiveGroqTool(
  name: string,
  args: Record<string, unknown>,
  ctx: {
    sessionManager?: LiveSessionManager;
    onDelegateVisualTask?: (instruction: string) => { ok: boolean; summary: string };
  },
): Promise<{ ok: boolean; summary: string; data?: unknown }> {
  if (killSwitch.isStopped()) return { ok: false, summary: 'Zablokowano przez Emergency Stop — wyłącz go na górnym pasku, aby wznowić.' };

  const needsDesktopLock = PHYSICAL_DESKTOP_TOOLS.has(name);
  const lockOwner = `live:${ctx.sessionManager?.getSnapshot().sessionId ?? 'session'}`;
  let acquiredTempLock = false;
  if (needsDesktopLock) {
    const snap = ctx.sessionManager?.getSnapshot();
    if (snap && !snap.desktopConsentGranted) {
      return { ok: false, summary: 'Wymagana zgoda na sterowanie pulpitem w NEXUS LIVE.' };
    }
    if (!taskResourceCoordinator.tryAcquire(lockOwner, ['desktop'])) {
      return { ok: false, summary: 'Pulpit jest obecnie zajęty przez inne zadanie Computer Use.' };
    }
    acquiredTempLock = !snap?.desktopConsentGranted;
  }

  try {
    let result: { ok: boolean; summary: string; data?: unknown; path?: string };
    switch (name) {
      case 'browser_list_tabs':
      case 'browser_open_url':
      case 'browser_switch_tab':
      case 'browser_read_page':
      case 'browser_click_text':
      case 'browser_type':
      case 'browser_search_youtube':
      case 'browser_select_youtube_result':
      case 'browser_go_back':
      case 'browser_close_tab':
      case 'browser_close_window':
      case 'browser_reload':
      case 'browser_scroll':
      case 'browser_media_control':
      case 'browser_fill_credentials':
        result = await cdpBrowserAction(name, args);
        break;
      case 'system_volume':
      case 'system_window_layout':
      case 'system_clipboard':
      case 'system_status':
        result = executeLiveSystemTool(name, args);
        break;
      case 'fs_mkdir':
        result = executeLiveInstantAction({ action: 'mkdir', path: String(args.path ?? '') });
        break;
      case 'fs_write_file':
        result = executeLiveInstantAction({ action: 'write_file', path: String(args.path ?? ''), content: String(args.content ?? '') });
        break;
      case 'fs_list_dir':
        result = executeLiveInstantAction({ action: 'list_dir', path: args.path ? String(args.path) : undefined });
        break;
      case 'desktop_open_app':
        result = executeLiveInstantAction({ action: 'open_app', app: String(args.app ?? '') });
        break;
      case 'desktop_close_app':
        result = executeLiveInstantAction({ action: 'close_app', app: String(args.app ?? '') });
        break;
      case 'desktop_focus_window':
        result = executeLiveInstantAction({ action: 'focus_window', title: String(args.title ?? '') });
        break;
      case 'desktop_click_text':
        result = executeLiveInstantAction({ action: 'click_text', text: String(args.text ?? ''), window: args.window ? String(args.window) : undefined });
        break;
      case 'desktop_press_keys':
        result = executeLiveInstantAction({ action: 'press_keys', keys: String(args.keys ?? '') });
        break;
      case 'see_screen':
        result = await analyzeScreenFree({ question: String(args.question ?? 'Co widać na ekranie?'), mode: 'describe' });
        break;
      case 'see_under_cursor':
        result = await analyzeUnderCursor({ question: String(args.question ?? 'Co znajduje się pod kursorem myszki?') });
        break;
      case 'desktop_mouse_at_cursor':
        result = executeLiveInstantAction({
          action: 'mouse_at_cursor',
          op: String(args.op ?? 'left_click') as 'left_click' | 'right_click' | 'double_click' | 'drag' | 'scroll',
          dx: typeof args.dx === 'number' ? args.dx : undefined,
          dy: typeof args.dy === 'number' ? args.dy : undefined,
          delta: typeof args.delta === 'number' ? args.delta : undefined,
        });
        break;
      case 'visual_click':
        result = await visualClickFree(String(args.target ?? ''));
        break;
      case 'edit_reel':
        result = await editReel({
          folderPath: String(args.folderPath ?? ''),
          targetDurationSec: typeof args.targetDurationSec === 'number' ? args.targetDurationSec : undefined,
          renderPreview: typeof args.renderPreview === 'boolean' ? args.renderPreview : true,
          captionStyle: args.captionStyle === 'hormozi' || args.captionStyle === 'tech' ? args.captionStyle : 'minimal',
          renderCaptionsOverlay: typeof args.renderCaptionsOverlay === 'boolean' ? args.renderCaptionsOverlay : true,
          language: args.language === 'pl' || args.language === 'en' ? args.language : 'auto',
        });
        break;
      case 'cancel_orchestrator_tasks': {
        result = cancelOrchestratorTasks({
          sessionId: ctx.sessionManager?.getSnapshot().sessionId ?? undefined,
          onAbortTts: () => ctx.sessionManager?.abortActiveTurn('cancel_orchestrator_tasks'),
        });
        break;
      }
      case 'delegate_visual_task': {
        const instruction = String(args.instruction ?? '').trim();
        if (!instruction) {
          result = { ok: false, summary: 'Brak instrukcji dla zadania wizyjnego.' };
        } else if (ctx.onDelegateVisualTask) {
          result = ctx.onDelegateVisualTask(instruction);
        } else if (ctx.sessionManager) {
          handoffLiveToOrchestrator({ prompt: instruction, sessionManager: ctx.sessionManager });
          result = { ok: true, summary: `Przekazano zadanie do Orchestratora: ${instruction}` };
        } else {
          result = { ok: false, summary: 'Brak aktywnej sesji do przekazania zadania.' };
        }
        break;
      }
      default:
        result = { ok: false, summary: `Nieznane narzędzie: ${name}` };
    }
    updateLiveContextFromTool(name, args, result);
    return result;
  } finally {
    if (acquiredTempLock) taskResourceCoordinator.release(lockOwner);
  }
}
