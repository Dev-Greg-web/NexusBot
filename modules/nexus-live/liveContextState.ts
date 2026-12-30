export interface LiveActiveContext {
  lastActiveApp: string | null;
  lastOpenedUrl: string | null;
  lastCreatedFilePath: string | null;
  lastToolName: string | null;
  lastYouTubeQuery: string | null;
  updatedAt: number;
}

const state: LiveActiveContext = {
  lastActiveApp: null,
  lastOpenedUrl: null,
  lastCreatedFilePath: null,
  lastToolName: null,
  lastYouTubeQuery: null,
  updatedAt: 0,
};

export function resetLiveContextState(): void {
  state.lastActiveApp = null;
  state.lastOpenedUrl = null;
  state.lastCreatedFilePath = null;
  state.lastToolName = null;
  state.lastYouTubeQuery = null;
  state.updatedAt = 0;
}

export function updateLiveContextFromTool(
  toolName: string,
  args: Record<string, unknown>,
  result: { ok: boolean; path?: string },
): void {
  if (!result.ok) return;
  state.lastToolName = toolName;
  state.updatedAt = Date.now();
  if (toolName === 'browser_open_url' && typeof args.url === 'string') {
    state.lastOpenedUrl = args.url;
    state.lastActiveApp = 'chrome';
  } else if (toolName === 'browser_search_youtube' && typeof args.query === 'string') {
    state.lastYouTubeQuery = args.query;
    state.lastActiveApp = 'chrome';
  } else if (toolName.startsWith('browser_')) {
    state.lastActiveApp = toolName === 'browser_close_window' ? null : 'chrome';
  } else if (toolName === 'desktop_open_app' && typeof args.app === 'string') {
    state.lastActiveApp = args.app;
  } else if (toolName === 'desktop_close_app') {
    state.lastActiveApp = null;
  } else if ((toolName === 'fs_write_file' || toolName === 'fs_mkdir') && (result.path || typeof args.path === 'string')) {
    state.lastCreatedFilePath = result.path ?? String(args.path);
  }
}

export function buildLiveContextBlock(): string {
  const parts: string[] = [];
  if (state.lastActiveApp) parts.push(`aktywna aplikacja: ${state.lastActiveApp}`);
  if (state.lastOpenedUrl) parts.push(`ostatni URL: ${state.lastOpenedUrl}`);
  if (state.lastYouTubeQuery) parts.push(`ostatnie wyszukiwanie YouTube: "${state.lastYouTubeQuery}"`);
  if (state.lastCreatedFilePath) parts.push(`ostatni plik/folder: ${state.lastCreatedFilePath}`);
  if (parts.length === 0) return '';
  return `[KONTEKST SESJI — używaj do zaimków „go/ją/ten/tamten”]: ${parts.join(' | ')}.`;
}

/**
 * Redaguje hasła zanim transkrypt trafi do historii UI lub logów,
 * zachowując czystą treść do wykonania logowania w bieżącej turze.
 */
export function redactCredentialsForTranscript(text: string): string {
  return text
    .replace(/(hasł[oa]|password|pass|pin)(\s*(?:to|jest|:|=)?\s*)(\S+)/gi, '$1$2[UKRYTE]')
    .replace(/\b(sk-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{10,})\b/g, '[UKRYTE]');
}
