export interface ExecutedToolEvidence {
  toolName: string;
  ok: boolean;
  verified: boolean;
  error?: string;
}

export interface ActionClaimGuardResult {
  allowed: boolean;
  text: string;
  blockedReason?: string;
}

const ACTION_INTENT_RE =
  /\b(otwórz|otworz|zamknij|kliknij|przeciągnij|przeciagnij|przełącz|przelacz|uruchom|wpisz|open|close|click|drag|focus|launch|switch\s+to|type)\b/i;

const CLAIMED_COMPLETION_RE =
  /\b(otworzyłem|otworzyłam|otwarto|zamknąłem|zamknęłam|zamknięto|zrobione|kliknąłem|kliknęłam|gotowe|uruchomiłem|uruchomiłam|wpisałem|wpisałam|przełączyłem|przełączyłam|opened|closed|clicked|launched|done)\b/i;

const FAKE_SIMULATION_RE =
  /(symulacja\s+generacj\w*|symulacja\s+link\w*|gflow-preview\.internal|internal\.nexus\.ai|\.internal\/)/i;

/**
 * Evidence-Locked Action Guard: prevents the assistant from claiming a
 * computer action succeeded — or fabricating simulated generations / fake
 * `.internal/` URLs — unless at least one tool actually returned
 * `{ ok: true, verified: true }` in the current turn.
 */
export function enforceVerifiedActionClaim(params: {
  userIntentText: string;
  assistantReply: string;
  executedTools: ExecutedToolEvidence[];
}): ActionClaimGuardResult {
  const intent = (params.userIntentText ?? '').trim();
  const reply = (params.assistantReply ?? '').trim();
  const tools = Array.isArray(params.executedTools) ? params.executedTools : [];
  const hasVerifiedSuccess = tools.some((t) => t.ok === true && t.verified === true);

  if (FAKE_SIMULATION_RE.test(reply) && !hasVerifiedSuccess) {
    return {
      allowed: false,
      blockedReason: 'SIMULATED_ACTION_FORBIDDEN',
      text: 'Operacja nie została wykonana: zablokowano symulację generacji / fikcyjny link `.internal/`. Narzędzie konektora (np. `mcp_google-flow_flow_generate_image`) nie zostało wywołane lub wymaga aktywnego połączenia w ustawieniach Konektorów MCP.',
    };
  }

  const isActionOrder = ACTION_INTENT_RE.test(intent);
  const claimsDone = CLAIMED_COMPLETION_RE.test(reply);
  if (!isActionOrder || !claimsDone) {
    return { allowed: true, text: params.assistantReply };
  }

  if (hasVerifiedSuccess) {
    return { allowed: true, text: params.assistantReply };
  }

  const last = tools[tools.length - 1];
  const detail = last
    ? `Ostatnie narzędzie (${last.toolName}) nie zostało zweryfikowane${last.error ? `: ${last.error}` : ' (ok=' + String(last.ok) + ', verified=' + String(last.verified) + ')'}.`
    : 'Nie wywołano żadnego zweryfikowanego narzędzia systemowego w tej turze.';

  return {
    allowed: false,
    blockedReason: 'UNVERIFIED_ACTION_CLAIM',
    text: `Nie mogę potwierdzić wykonania tej akcji — brak zweryfikowanego dowodu z systemu. ${detail}`,
  };
}
