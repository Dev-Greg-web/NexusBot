import { describe, expect, it } from 'vitest';
import { nextReopenRequestAfterDecision, shouldResetDismissedNotice } from '../utils/desktopControlHandoffState';

describe('AUDIT-019: DesktopControlHandoff state transitions', () => {
  it('re-shows USER_CONTROL banner when transitioning from AI_CONTROL or reason changes', () => {
    expect(shouldResetDismissedNotice({
      prevState: 'AI_CONTROL',
      prevReason: null,
      nextState: 'USER_CONTROL',
      nextReason: 'reclaimed',
      dismissedControlNotice: true,
    })).toBe(true);

    expect(shouldResetDismissedNotice({
      prevState: 'USER_CONTROL',
      prevReason: 'first',
      nextState: 'USER_CONTROL',
      nextReason: 'first',
      dismissedControlNotice: true,
    })).toBe(false);

    expect(shouldResetDismissedNotice({
      prevState: 'USER_CONTROL',
      prevReason: 'first',
      nextState: 'USER_CONTROL',
      nextReason: 'second',
      dismissedControlNotice: true,
    })).toBe(true);
  });

  it('re-collapses deferred request card when clicking later a second time', () => {
    expect(nextReopenRequestAfterDecision('req-1', 'req-1', 'later')).toBeNull();
    expect(nextReopenRequestAfterDecision('req-1', 'req-1', 'approve')).toBeNull();
    expect(nextReopenRequestAfterDecision('req-1', 'req-1', 'deny')).toBeNull();
    expect(nextReopenRequestAfterDecision('req-2', 'req-1', 'later')).toBe('req-2');
  });
});
