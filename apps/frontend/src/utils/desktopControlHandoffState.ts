export interface HandoffUiTransitionInput {
  prevState: string | null;
  prevReason: string | null;
  nextState: string | null;
  nextReason: string | null;
  dismissedControlNotice: boolean;
}

export function shouldResetDismissedNotice(input: HandoffUiTransitionInput): boolean {
  if (!input.dismissedControlNotice) return false;
  if (input.nextState === 'USER_CONTROL') {
    if (input.prevState !== 'USER_CONTROL') return true;
    if (input.nextReason && input.nextReason !== input.prevReason) return true;
  }
  return false;
}

export function nextReopenRequestAfterDecision(
  currentReopenId: string | null,
  requestId: string,
  decision: 'approve' | 'later' | 'deny',
): string | null {
  if (decision === 'later' && currentReopenId === requestId) return null;
  if (decision !== 'later' && currentReopenId === requestId) return null;
  return currentReopenId;
}
