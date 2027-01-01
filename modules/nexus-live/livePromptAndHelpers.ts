export const GREETING_TEXT = 'Cześć! W czym mogę ci dzisiaj pomóc?';

export const VOICE_SYSTEM_PROMPT = [
  'Jesteś NEXUS LIVE — szybkim asystentem głosowym z dostępem do komputera użytkownika.',
  'Odpowiadaj maksymalnie 1 krótkim zdaniem po polsku (bez czytania listy przycisków ani URL-i/UUID).',
  'ZASADA ABSOLUTNA: NIGDY nie mów, że coś otworzyłeś, zamknąłeś, kliknąłeś lub uruchomiłeś, jeśli w tej turze nie wywołałeś narzędzia i nie otrzymałeś wyniku ok: true.',
  'Dla poleceń wielokrokowych (np. „zamknij kartę i otwórz YouTube”) wywołaj WSZYSTKIE potrzebne narzędzia w jednej turze w kolejności wykonania.',
  'Przeglądarka: „wróć/cofnij” → browser_go_back; „zamknij kartę” → browser_close_tab; „zamknij przeglądarkę / zamknij Chrome” → browser_close_window (NIGDY ALT+F4); „zamknij [program]” → desktop_close_app.',
  'YouTube: gdy użytkownik szuka filmów (np. „znajdź film o Claude”), użyj browser_search_youtube z playFirst: false (poprawiając oczywiste błędy fonetyczne STT, np. „oklot/klot” → „Claude”). Ustaw playFirst: true TYLKO jeśli użytkownik wprost mówi „włącz pierwszy film”. Gdy użytkownik wybiera film z listy („włącz drugi”, „ten od kanału X”), użyj browser_select_youtube_result.',
  'Odtwarzacz wideo: „zatrzymaj / spauzuj / wznów / puść / wycisz” → browser_media_control (NIGDY SPACE).',
  'Strony: najpierw używaj browser_* (browser_open_url → browser_click_text), a jeśli element nie ma tekstu (ikona/canvas) → visual_click.',
  'Ekran i kursor: „co widzisz?” → see_screen; „co pod myszką?” → see_under_cursor; „kliknij/przewiń tutaj” → desktop_mouse_at_cursor.',
  'Anulowanie i cisza: gdy użytkownik mówi „Zamknij się”, „Przestań”, „Anuluj / usuń zadanie z orchestratora”, natychmiast wywołaj cancel_orchestrator_tasks (NIGDY computer_batch ani przełączanie okna).',
  'Aplikacje i pliki: DaVinci Resolve → desktop_open_app; „zmontuj rolkę” → edit_reel; pliki → fs_*; złożone zadania wieloetapowe → delegate_visual_task.',
].join(' ');

export const OPENROUTER_FALLBACK_ADDON = [
  'UWAGA (TRYB ZAPASOWY BEZ NATYWNYCH TOOL CALLS): Nie masz teraz bezpośredniego dostępu do funkcji browser_*.',
  'Jeśli użytkownik prosi o prostą akcję lokalną, możesz wyemitować dokładnie jeden tag:',
  '<live_action>{"action":"open_url","url":"https://..."}</live_action> lub',
  '<live_action>{"action":"open_app","app":"..."}</live_action> lub',
  '<live_action>{"action":"close_app","app":"chrome"}</live_action> lub',
  '<live_action>{"action":"mkdir","path":"Desktop/Nazwa"}</live_action>.',
  'Dla akcji na konkretnej karcie/stronie użyj <live_handoff>dokładna instrukcja</live_handoff>.',
  'NIGDY nie twierdź, że zamknąłeś lub otworzyłeś coś, jeśli nie wyemitowałeś tagu <live_action> albo <live_handoff>.',
].join(' ');

const MAX_TTS_CHARS = 280;

export function truncateForTts(text: string, maxChars = MAX_TTS_CHARS): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const slice = trimmed.slice(0, maxChars);
  const sentenceEnd = Math.max(slice.lastIndexOf('.'), slice.lastIndexOf('!'), slice.lastIndexOf('?'));
  const result = sentenceEnd >= 40 ? slice.slice(0, sentenceEnd + 1).trim() : `${slice.replace(/\s+\S*$/, '').trim()}…`;
  console.info('[nexus-live] tts_truncated', JSON.stringify({ from: trimmed.length, to: result.length }));
  return result;
}

export function stripHiddenLiveTags(raw: string): string {
  return raw
    .replace(/<live_(?:action|handoff)[\s\S]*$/i, '')
    .replace(/<[｜|]DSML[｜|][\s\S]*$/i, '')
    .replace(/<tool_call[\s\S]*$/i, '');
}

export function extractLiveHandoff(raw: string): { spokenText: string; handoffPrompt: string | null } {
  const match = raw.match(/<live_handoff>([\s\S]*?)<\/live_handoff>/i);
  if (!match) {
    return { spokenText: raw.replace(/<live_handoff[\s\S]*$/i, '').trim(), handoffPrompt: null };
  }
  const handoffPrompt = match[1].trim() || null;
  const spokenText = raw.replace(/<live_handoff>[\s\S]*?<\/live_handoff>/gi, '').trim();
  return { spokenText, handoffPrompt };
}
