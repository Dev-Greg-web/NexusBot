import type { DesktopSnapshotSample } from './liveDesktopObserver.ts';
import { computePngFrameDiff } from './screenFrameDiff.ts';

export const VERIFIED_EFFECT_TOOLS = new Set([
  'computer_click',
  'computer_type',
  'computer_key',
  'computer_drag',
  'computer_scroll',
  'computer_invoke',
  'computer_select',
  'computer_set_value',
  'computer_batch',
  'input_key_hold',
  'input_mouse_move_relative',
  'input_mouse_drag',
  'uia_action',
]);

export interface PostActionVerification {
  effectDetected: boolean;
  verified?: boolean;
  errorCode?: 'NO_VISIBLE_EFFECT_AFTER_ACTION';
  diffPercent?: number;
  windowChanged: boolean;
  hashChanged: boolean;
  uiaChanged: boolean;
  summary: string;
}

export function verifyPostActionEffect(params: {
  toolName: string;
  before: DesktopSnapshotSample | null;
  after: DesktopSnapshotSample | null;
  beforePng?: Buffer | null;
  afterPng?: Buffer | null;
  uiaBefore?: string | null;
  uiaAfter?: string | null;
}): PostActionVerification {
  const { toolName, before, after, beforePng, afterPng, uiaBefore, uiaAfter } = params;
  if (!before || !after) {
    if (beforePng && afterPng) {
      const frame = computePngFrameDiff(beforePng, afterPng);
      if (!frame.changed) {
        return {
          effectDetected: false,
          verified: false,
          errorCode: 'NO_VISIBLE_EFFECT_AFTER_ACTION',
          diffPercent: frame.diffPercent,
          windowChanged: false,
          hashChanged: false,
          uiaChanged: false,
          summary: `NO_VISIBLE_EFFECT_AFTER_ACTION: screen diff ${frame.diffPercent}% after ${toolName}.`,
        };
      }
      return {
        effectDetected: true,
        verified: true,
        diffPercent: frame.diffPercent,
        windowChanged: false,
        hashChanged: true,
        uiaChanged: false,
        summary: `Effect detected after ${toolName}: screen diff ${frame.diffPercent}%.`,
      };
    }
    return {
      effectDetected: false,
      verified: false,
      windowChanged: false,
      hashChanged: false,
      uiaChanged: false,
      summary: `Post-action state could not be compared for ${toolName} (missing before/after sample).`,
    };
  }

  const prevWin = before.activeWindow?.trim() ?? null;
  const nextWin = after.activeWindow?.trim() ?? null;
  const windowChanged = prevWin !== nextWin
    || (Boolean(before.windowId && after.windowId) && before.windowId !== after.windowId);
  let hashChanged = Boolean(before.screenHash && after.screenHash && before.screenHash !== after.screenHash);
  let diffPercent: number | undefined;
  if (beforePng && afterPng) {
    const frame = computePngFrameDiff(beforePng, afterPng);
    diffPercent = frame.diffPercent;
    hashChanged = frame.changed;
  }
  const uiaChanged = typeof uiaBefore === 'string' && typeof uiaAfter === 'string' && uiaBefore !== uiaAfter;
  const effectDetected = windowChanged || hashChanged || uiaChanged;

  if (!effectDetected) {
    return {
      effectDetected: false,
      verified: false,
      errorCode: 'NO_VISIBLE_EFFECT_AFTER_ACTION',
      diffPercent,
      windowChanged: false,
      hashChanged: false,
      uiaChanged: false,
      summary: `NO_VISIBLE_EFFECT_AFTER_ACTION: No visible desktop change detected after ${toolName}.`,
    };
  }

  const reasons: string[] = [];
  if (windowChanged) reasons.push(`window "${prevWin ?? 'unknown'}" -> "${nextWin ?? 'unknown'}"`);
  if (hashChanged) reasons.push(diffPercent !== undefined ? `screen diff ${diffPercent}%` : 'screen pixels changed');
  if (uiaChanged) reasons.push('UI element state changed');
  return {
    effectDetected: true,
    verified: true,
    diffPercent,
    windowChanged,
    hashChanged,
    uiaChanged,
    summary: `Effect detected after ${toolName}: ${reasons.join(', ')}.`,
  };
}
