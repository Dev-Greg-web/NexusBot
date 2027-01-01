export type OfflineErrorCode =
  | 'PROTECTED_PROCESS'
  | 'EMERGENCY_STOP'
  | 'CONFIRMATION_REQUIRED'
  | 'UNAPPROVED_PATH'
  | 'CLOUD_UNAVAILABLE'
  | 'WINDOW_NOT_FOUND'
  | 'APP_NOT_FOUND'
  | 'ACTION_FAILED'
  | 'CONSENT_REQUIRED'
  | 'ELEMENT_NOT_FOUND';

export const NON_RETRIABLE_ERROR_CODES: ReadonlySet<string> = new Set([
  'PROTECTED_PROCESS',
  'EMERGENCY_STOP',
  'CONFIRMATION_REQUIRED',
  'UNAPPROVED_PATH',
  'CLOUD_UNAVAILABLE',
]);

export type OfflineActionResult =
  | {
      ok: true;
      reply: string;
      action: string;
      durationMs: number;
      data?: unknown;
    }
  | {
      ok: false;
      reply: string;
      errorCode: string;
      retriableByAi: boolean;
      attemptedAction: string;
      durationMs: number;
    };

export function isRetriableOfflineError(errorCode: string, requested = true): boolean {
  if (NON_RETRIABLE_ERROR_CODES.has(errorCode)) return false;
  return requested;
}

export function offlineOk(
  action: string,
  durationMs: number,
  options?: { reply?: string; data?: unknown },
): OfflineActionResult {
  const reply = options?.reply?.trim() || 'Gotowe.';
  return {
    ok: true,
    reply,
    action,
    durationMs: Math.max(0, Math.round(durationMs)),
    ...(options?.data !== undefined ? { data: options.data } : {}),
  };
}

export function offlineFact(
  action: string,
  fact: string,
  durationMs: number,
  data?: unknown,
): OfflineActionResult {
  const clean = fact.trim().replace(/\s+/g, ' ');
  return offlineOk(action, durationMs, {
    reply: clean ? (/[.!?]$/.test(clean) ? clean : `${clean}.`) : 'Gotowe.',
    data,
  });
}

export function offlineError(
  attemptedAction: string,
  errorCode: OfflineErrorCode | string,
  reason: string,
  durationMs: number,
  retriable = false,
): OfflineActionResult {
  const cleanReason = reason.trim().replace(/^Błąd:\s*/i, '').replace(/\.$/, '');
  const reply = `Błąd: ${cleanReason || errorCode}.`;
  return {
    ok: false,
    reply,
    errorCode,
    retriableByAi: isRetriableOfflineError(errorCode, retriable),
    attemptedAction,
    durationMs: Math.max(0, Math.round(durationMs)),
  };
}

export function offlineCloudUnavailable(attemptedAction: string, durationMs = 0): OfflineActionResult {
  return offlineError(
    attemptedAction,
    'CLOUD_UNAVAILABLE',
    'akcja lokalna Windows jest niedostępna w trybie chmurowym',
    durationMs,
    false,
  );
}

export function offlineConfirmationRequired(attemptedAction: string, label: string, durationMs = 0): OfflineActionResult {
  return offlineError(
    attemptedAction,
    'CONFIRMATION_REQUIRED',
    `akcja „${label}” wymaga potwierdzenia użytkownika`,
    durationMs,
    false,
  );
}

export function offlineProtectedProcess(attemptedAction: string, target: string, durationMs = 0): OfflineActionResult {
  return offlineError(
    attemptedAction,
    'PROTECTED_PROCESS',
    `proces „${target}” jest chroniony i nie może zostać zamknięty`,
    durationMs,
    false,
  );
}

export function offlineEmergencyStop(attemptedAction: string, durationMs = 0): OfflineActionResult {
  return offlineError(
    attemptedAction,
    'EMERGENCY_STOP',
    'aktywny Emergency Stop blokuje operację',
    durationMs,
    false,
  );
}

export function formatOfflineErrorForAi(result: Extract<OfflineActionResult, { ok: false }>): string {
  const reason = result.reply.replace(/^Błąd:\s*/i, '').trim();
  return `[Próba offline: ${result.attemptedAction} → Błąd: ${reason}]`;
}
