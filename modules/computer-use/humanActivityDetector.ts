export interface CursorSample {
  x: number;
  y: number;
  now: number;
  aiControlActive: boolean;
}

export interface HumanActivityResult {
  humanDetected: boolean;
  deltaPx: number;
  reason?: string;
}

export interface HumanActivityDetectorOptions {
  moveThresholdPx?: number;
  confirmWindowMs?: number;
  requiredConsecutiveMoves?: number;
  aiGraceMs?: number;
}

const AI_MOUSE_TOOLS = new Set([
  'computer_move',
  'computer_mouse_move',
  'computer_click',
  'computer_double_click',
  'computer_right_click',
  'computer_drag',
  'computer_scroll',
]);

export function isAiMouseTool(toolName: string): boolean {
  return AI_MOUSE_TOOLS.has(toolName);
}

/**
 * Classifies physical human mouse movement while AI holds desktop control.
 * Ignores idle cursors and movement occurring during AI mouse tool execution
 * or its short post-execution grace window.
 */
export class HumanActivityDetector {
  private readonly moveThresholdPx: number;
  private readonly confirmWindowMs: number;
  private readonly requiredConsecutiveMoves: number;
  private readonly aiGraceMs: number;

  private aiMouseDepth = 0;
  private aiMouseGraceUntil = 0;
  private lastCursor: { x: number; y: number } | null = null;
  private consecutiveMoves = 0;
  private lastMoveAt = 0;

  constructor(opts: HumanActivityDetectorOptions = {}) {
    this.moveThresholdPx = opts.moveThresholdPx ?? 32;
    this.confirmWindowMs = opts.confirmWindowMs ?? 500;
    this.requiredConsecutiveMoves = opts.requiredConsecutiveMoves ?? 2;
    this.aiGraceMs = opts.aiGraceMs ?? 350;
  }

  beginAiMouseAction(): void {
    this.aiMouseDepth += 1;
    this.consecutiveMoves = 0;
  }

  endAiMouseAction(now = Date.now()): void {
    this.aiMouseDepth = Math.max(0, this.aiMouseDepth - 1);
    if (this.aiMouseDepth === 0) {
      this.aiMouseGraceUntil = now + this.aiGraceMs;
      this.lastCursor = null;
      this.consecutiveMoves = 0;
    }
  }

  isAiMouseActive(now = Date.now()): boolean {
    return this.aiMouseDepth > 0 || now < this.aiMouseGraceUntil;
  }

  reset(): void {
    this.aiMouseDepth = 0;
    this.aiMouseGraceUntil = 0;
    this.lastCursor = null;
    this.consecutiveMoves = 0;
    this.lastMoveAt = 0;
  }

  evaluateCursorSample(sample: CursorSample): HumanActivityResult {
    const { x, y, now, aiControlActive } = sample;
    if (!aiControlActive) {
      this.lastCursor = { x, y };
      this.consecutiveMoves = 0;
      return { humanDetected: false, deltaPx: 0 };
    }

    if (this.isAiMouseActive(now)) {
      this.lastCursor = null;
      this.consecutiveMoves = 0;
      return { humanDetected: false, deltaPx: 0 };
    }

    if (!this.lastCursor) {
      this.lastCursor = { x, y };
      return { humanDetected: false, deltaPx: 0 };
    }

    const deltaPx = Math.hypot(x - this.lastCursor.x, y - this.lastCursor.y);
    this.lastCursor = { x, y };

    if (deltaPx < this.moveThresholdPx) {
      if (now - this.lastMoveAt > this.confirmWindowMs) {
        this.consecutiveMoves = 0;
      }
      return { humanDetected: false, deltaPx };
    }

    if (now - this.lastMoveAt <= this.confirmWindowMs) {
      this.consecutiveMoves += 1;
    } else {
      this.consecutiveMoves = 1;
    }
    this.lastMoveAt = now;

    if (this.consecutiveMoves >= this.requiredConsecutiveMoves) {
      this.consecutiveMoves = 0;
      return {
        humanDetected: true,
        deltaPx,
        reason: `Physical mouse movement detected (${Math.round(deltaPx)}px).`,
      };
    }

    return { humanDetected: false, deltaPx };
  }
}

export const humanActivityDetector = new HumanActivityDetector();
