import { emitTransientEvent, type GeminiWorkflowGuideEvent } from '../../../shared/event-hub/eventHub.ts';

export type GeminiGuidePhaseKey =
  | 'auth'
  | 'step1_chat'
  | 'step1_pdf'
  | 'step2_lyria'
  | 'step3_opening'
  | 'step3_waiting_mp4'
  | 'done'
  | 'error';

let latestGuide: GeminiWorkflowGuideEvent | null = null;

export function buildGeminiGuideEvent(
  projectId: string,
  phase: GeminiGuidePhaseKey,
  opts?: { errorMessage?: string; startedAt?: number; timestamp?: number },
): GeminiWorkflowGuideEvent {
  const timestamp = opts?.timestamp ?? Date.now();
  const startedAt = opts?.startedAt ?? timestamp;

  switch (phase) {
    case 'auth':
      return {
        type: 'gemini_workflow_guide', projectId, step: 0, state: 'awaiting_user',
        title: 'Krok 0 · Logowanie / VPN',
        instruction: 'Zaloguj się i włącz VPN (np. USA), następnie kliknij:',
        actionLabel: 'Sprawdź i Start', actionType: 'resume_auth', timestamp,
      };
    case 'step1_chat':
      return {
        type: 'gemini_workflow_guide', projectId, step: 1, state: 'working',
        title: 'Krok 1 · Promptbook (Chat)',
        instruction: 'Wysyłam prompt do Gemini Chat i czekam na odpowiedź…',
        startedAt, timestamp,
      };
    case 'step1_pdf':
      return {
        type: 'gemini_workflow_guide', projectId, step: 1, state: 'working',
        title: 'Krok 1 · Promptbook.md',
        instruction: 'Zapisuję Promptbook.md (UTF-8) do Media Vault…',
        startedAt, timestamp,
      };
    case 'step2_lyria':
      return {
        type: 'gemini_workflow_guide', projectId, step: 2, state: 'awaiting_user',
        title: 'Krok 2 · Muzyka (ten sam czat)',
        instruction: '1. Przejrzyj Promptbook.md · 2. W tym samym czacie wyślij prompt do Lyria 3.5 i pobierz .mp3 · 3. Dodaj plik .mp3 w NEXUS.',
        actionLabel: 'Kopiuj prompt', actionType: 'copy_lyria_prompt',
        secondaryActionLabel: 'Otwórz NEXUS', secondaryActionType: 'open_nexus',
        timestamp,
      };
    case 'step3_opening':
      return {
        type: 'gemini_workflow_guide', projectId, step: 3, state: 'working',
        title: 'Krok 3 · Gemini Task',
        instruction: 'Otwieram nowy czat w trybie Task i wysyłam prompt renderu…',
        startedAt, timestamp,
      };
    case 'step3_waiting_mp4':
      return {
        type: 'gemini_workflow_guide', projectId, step: 3, state: 'awaiting_user',
        title: 'Krok 3 · Render .mp4',
        instruction: 'Czekam na gotowy plik .mp4 (po zapisie usunę oba czaty).',
        actionLabel: 'Otwórz NEXUS', actionType: 'open_nexus', timestamp,
      };
    case 'done':
      return {
        type: 'gemini_workflow_guide', projectId, step: 4, state: 'done',
        title: 'Gotowe!',
        instruction: 'Gotowe! MP4 i Promptbook.md zapisane w Media Vault.',
        actionLabel: 'Otwórz w NEXUS', actionType: 'open_nexus', timestamp,
      };
    case 'error':
      return {
        type: 'gemini_workflow_guide', projectId, step: 3, state: 'error',
        title: 'Uwaga · Gemini Pro Web',
        instruction: (opts?.errorMessage || 'Wystąpił błąd w przepływie Gemini Pro Web.').slice(0, 140),
        actionLabel: 'Otwórz w NEXUS', actionType: 'open_nexus', timestamp,
      };
  }
}

export function emitGeminiGuide(
  projectId: string,
  phase: GeminiGuidePhaseKey,
  opts?: { errorMessage?: string; startedAt?: number },
): GeminiWorkflowGuideEvent {
  const evt = buildGeminiGuideEvent(projectId, phase, opts);
  latestGuide = evt;
  try {
    emitTransientEvent(evt);
  } catch {
    // Pure unit tests may not initialize SQLite backing for eventHub
  }
  return evt;
}

export function getLatestGeminiGuide(): GeminiWorkflowGuideEvent | null {
  return latestGuide;
}
