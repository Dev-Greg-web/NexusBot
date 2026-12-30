import type { ComputerOverlayAction, ComputerOverlayState } from '../../shared/event-hub/eventHub.ts';

export function controlOperationSummary(toolName: string, args: Record<string, unknown>): string {
  if (toolName === 'computer_click') {
    const button = args.button === 'right' ? 'prawym przyciskiem ' : args.button === 'middle' ? 'środkowym przyciskiem ' : '';
    return `Kliknięcie ${button}w oknie aplikacji`;
  }
  if (toolName === 'computer_type' || toolName === 'computer_set_value') return 'Wpisanie tekstu do aktywnego pola';
  if (toolName.startsWith('computer_key')) return 'Naciśnięcie klawisza w aktywnym oknie';
  if (toolName === 'computer_launch') {
    const app = typeof args.path === 'string' ? args.path.split(/[\\/]/).pop() : '';
    return app ? `Uruchomienie aplikacji ${app}` : 'Uruchomienie aplikacji';
  }
  if (toolName === 'computer_focus') return 'Zmiana aktywnego okna';
  if (toolName === 'computer_close_window') return 'Zamknięcie okna aplikacji';
  if (toolName.startsWith('davinci_')) return 'Interakcja z DaVinci Resolve';
  if (toolName.startsWith('gemini_')) return 'Otwarcie aplikacji Gemini';
  if (toolName.startsWith('notebooklm_')) return 'Otwarcie aplikacji NotebookLM';
  return `Wykonanie akcji pulpitu (${toolName})`;
}

export interface MappedOverlayMeta {
  action: ComputerOverlayAction;
  state: ComputerOverlayState;
  x?: number;
  y?: number;
  fromX?: number;
  fromY?: number;
  toX?: number;
  toY?: number;
  dx?: number;
  dy?: number;
  button?: 'left' | 'right' | 'middle';
  count?: number;
  hasCoords: boolean;
  windowLabel?: string;
}

export function mapToolToOverlayMeta(
  toolName: string,
  args: Record<string, unknown>,
  activeWindow: string | null,
): MappedOverlayMeta | null {
  const num = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined;
  const str = (v: unknown): string | undefined =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, 64) : undefined;

  if (toolName === 'computer_move') {
    const x = num(args.x);
    const y = num(args.y);
    return { action: 'move', state: 'MOVING', x, y, hasCoords: x !== undefined && y !== undefined };
  }
  if (toolName === 'computer_mouse_move') {
    return { action: 'move', state: 'MOVING', dx: num(args.dx), dy: num(args.dy), hasCoords: false };
  }
  if (toolName === 'computer_click') {
    const x = num(args.x);
    const y = num(args.y);
    const button = args.button === 'right' || args.button === 'middle' ? args.button : 'left';
    const count = num(args.count) ?? 1;
    const action: ComputerOverlayAction =
      button === 'right' ? 'right_click' : count >= 2 ? 'double_click' : 'click';
    return { action, state: 'CLICKING', x, y, button, count, hasCoords: x !== undefined && y !== undefined };
  }
  if (toolName === 'computer_drag') {
    const fromX = num(args.fromX);
    const fromY = num(args.fromY);
    const toX = num(args.toX);
    const toY = num(args.toY);
    return {
      action: 'drag',
      state: 'MOVING',
      fromX,
      fromY,
      toX,
      toY,
      x: toX,
      y: toY,
      hasCoords: fromX !== undefined && fromY !== undefined && toX !== undefined && toY !== undefined,
    };
  }
  if (toolName === 'computer_scroll') {
    const x = num(args.x);
    const y = num(args.y);
    return { action: 'scroll', state: 'MOVING', x, y, dx: num(args.dx), dy: num(args.dy), hasCoords: x !== undefined && y !== undefined };
  }
  if (toolName === 'computer_type' || toolName === 'computer_set_value') {
    // Strictly omit text content so passwords/private input never reach overlay
    return { action: 'typing', state: 'TYPING', hasCoords: false };
  }
  if (toolName === 'computer_key' || toolName === 'computer_key_down' || toolName === 'computer_key_up') {
    return { action: 'key', state: 'TYPING', hasCoords: false };
  }
  if (toolName === 'computer_screenshot') {
    return { action: 'screenshot', state: 'OBSERVING', hasCoords: false, windowLabel: activeWindow ?? undefined };
  }
  if (toolName === 'computer_focus' || toolName === 'computer_launch' || toolName === 'computer_desktop') {
    const label = str(args.title) ?? (toolName === 'computer_launch' ? str(args.path)?.split(/[\\/]/).pop() : undefined);
    return { action: 'window_switch', state: 'WAITING', hasCoords: false, windowLabel: label };
  }
  if (toolName === 'computer_verify_state' || toolName === 'computer_ocr' || toolName === 'computer_read_screen' || toolName === 'computer_find') {
    return { action: 'verify', state: 'VERIFYING', hasCoords: false };
  }
  if (toolName === 'computer_wait' || toolName === 'computer_wait_window' || toolName === 'computer_wait_element') {
    return { action: 'wait', state: 'WAITING', hasCoords: false };
  }
  return null;
}
