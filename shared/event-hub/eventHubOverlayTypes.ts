export type ComputerOverlayAction =
  | 'session_started'
  | 'session_stopped'
  | 'screenshot'
  | 'move'
  | 'click'
  | 'double_click'
  | 'right_click'
  | 'drag'
  | 'scroll'
  | 'typing'
  | 'key'
  | 'window_switch'
  | 'verify'
  | 'wait'
  | 'task_completed'
  | 'task_failed'
  | 'control_reclaimed'
  | 'emergency_stop';

export type ComputerOverlayState =
  | 'OBSERVING'
  | 'MOVING'
  | 'CLICKING'
  | 'TYPING'
  | 'WAITING'
  | 'VERIFYING'
  | 'STOPPED'
  | 'IDLE'
  | 'USER_CONTROL'
  | 'RELEASING';

export interface ComputerOverlayEvent {
  type: 'computer.overlay';
  sessionId: string;
  agentId: string;
  agentName: string;
  taskSummary?: string;
  operationSummary?: string;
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
  monitor?: string;
  windowLabel?: string;
  status: 'started' | 'executed' | 'verified' | 'error' | 'blocked' | 'cancelled';
  timestamp: number;
}

