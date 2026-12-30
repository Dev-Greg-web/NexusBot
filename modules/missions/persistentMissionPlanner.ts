import { runMissionLlm } from './persistentMissionLlm.ts';
import {
  detectIrreversibleExternalAction,
  redactMissionText,
  type MissionCheckpoint,
  type MissionErrorEntry,
  type MissionPlanStep,
  type MissionVerificationType,
  type PersistentExecutionMode,
  type PersistentMissionRecord,
} from './persistentMissionTypes.ts';

export const MAX_STEP_ATTEMPTS = 3;

const CODE_KEYWORDS_RE =
  /\b(kod|code|refactor|refaktoryz|fix|napraw|implement|wdroż|test|vitest|build|typecheck|repo|branch|plik|komponent|moduł|api|backend|frontend)\b/i;

const BROWSER_KEYWORDS_RE =
  /\b(browser|przeglądark|playwright|ui|ekran|strona|url|http|zrzut|screenshot|e2e|localhost)\b/i;

export function suggestWorkspaceBranch(
  missionId: string,
  goalPrompt: string,
  mode: PersistentExecutionMode,
): string | null {
  if (mode !== 'autonomous') return null;
  if (!CODE_KEYWORDS_RE.test(goalPrompt)) return null;
  const shortId = missionId.replace(/^msn-/, '').slice(0, 8);
  return `mission/${shortId}`;
}

function inferVerificationType(text: string, hasUrl: boolean): MissionVerificationType {
  if (detectIrreversibleExternalAction(text).risky) return 'manual_approval';
  if (CODE_KEYWORDS_RE.test(text)) return 'code_check';
  if (hasUrl || BROWSER_KEYWORDS_RE.test(text)) return hasUrl ? 'http_check' : 'browser_check';
  return 'analysis_check';
}

function extractExplicitClauses(goalPrompt: string): string[] {
  const numbered = goalPrompt
    .split(/(?:^|\s)\d+[.)]\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
  if (numbered.length >= 2) {
    return numbered.slice(0, 4).map((s) => s.slice(0, 120));
  }
  const semi = goalPrompt
    .split(/\s*;\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
  if (semi.length >= 3) {
    return semi.slice(0, 4).map((s) => s.slice(0, 120));
  }
  return [];
}

export function buildInitialMissionPlan(mission: PersistentMissionRecord): MissionPlanStep[] {
  const hasUrl = Boolean(mission.targetUrl && /^https?:\/\//i.test(mission.targetUrl));
  if (mission.executionMode === 'monitor') {
    return [
      {
        id: 'step-1',
        title: 'Monitorowanie celu i rejestracja zmian',
        verificationType: hasUrl ? 'http_check' : 'analysis_check',
        status: 'pending',
        attempts: 0,
        maxAttempts: MAX_STEP_ATTEMPTS,
      },
    ];
  }

  const clauses = extractExplicitClauses(mission.goalPrompt);
  if (clauses.length >= 2) {
    return clauses.map((title, idx) => {
      const risky = detectIrreversibleExternalAction(title).risky;
      return {
        id: `step-${idx + 1}`,
        title,
        verificationType: inferVerificationType(title, hasUrl),
        status: 'pending',
        attempts: 0,
        maxAttempts: MAX_STEP_ATTEMPTS,
        ...(risky ? { requiresApproval: true } : {}),
      };
    });
  }

  const mainVType = inferVerificationType(mission.goalPrompt, hasUrl);
  const goalRisky = detectIrreversibleExternalAction(mission.goalPrompt).risky;
  const verifyVType: MissionVerificationType = CODE_KEYWORDS_RE.test(mission.goalPrompt)
    ? 'code_check'
    : hasUrl
      ? 'http_check'
      : 'analysis_check';

  return [
    {
      id: 'step-1',
      title: 'Analiza wymagań i dekompozycja celu',
      verificationType: 'analysis_check',
      status: 'pending',
      attempts: 0,
      maxAttempts: MAX_STEP_ATTEMPTS,
    },
    {
      id: 'step-2',
      title: `Wykonanie głównego zadania: ${mission.goalPrompt.slice(0, 65)}`,
      verificationType: mainVType,
      status: 'pending',
      attempts: 0,
      maxAttempts: MAX_STEP_ATTEMPTS,
      ...(goalRisky ? { requiresApproval: true } : {}),
    },
    {
      id: 'step-3',
      title: 'Weryfikacja jakości i przygotowanie podsumowania',
      verificationType: verifyVType,
      status: 'pending',
      attempts: 0,
      maxAttempts: MAX_STEP_ATTEMPTS,
    },
  ];
}

export function selectNextPendingStep(plan: MissionPlanStep[]): MissionPlanStep | null {
  return plan.find((s) => s.status === 'pending' || s.status === 'running') ?? null;
}

export async function planMissionWithLlm(
  mission: PersistentMissionRecord,
): Promise<{ plan: MissionPlanStep[]; provider?: string; modelId?: string; tokensUsed: number }> {
  if (mission.executionMode === 'monitor') {
    return { plan: buildInitialMissionPlan(mission), tokensUsed: 0 };
  }
  const hasUrl = Boolean(mission.targetUrl && /^https?:\/\//i.test(mission.targetUrl));
  const systemPrompt = [
    'Jesteś planerem autonomicznych misji NEXUS.',
    'Rozbij cel użytkownika na 2 do 4 konkretnych, merytorycznych kroków w języku polskim.',
    'Ostatni krok powinien zawsze tworzyć pełne, gotowe podsumowanie/rekomendację odpowiadającą na cały cel.',
    'Zwróć WYŁĄCZNIE poprawny obiekt JSON w formacie:',
    '{"steps":[{"title":"...","verificationType":"analysis_check|code_check|http_check|browser_check|file_check"}]}',
  ].join('\n');
  const userPrompt = `Cel misji: ${mission.goalPrompt}${hasUrl ? `\nURL źródłowy: ${mission.targetUrl}` : ''}`;

  try {
    const llm = await runMissionLlm({
      systemPrompt,
      userPrompt,
      maxTokens: 600,
      temperature: 0.2,
      agentId: mission.agentId,
      taskId: `${mission.id}-plan`,
    });
    const fenced = llm.text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenced ? fenced[1].trim() : llm.text;
    const sIdx = candidate.indexOf('{');
    const eIdx = candidate.lastIndexOf('}');
    if (sIdx < 0 || eIdx <= sIdx) throw new Error('Brak obiektu JSON w planie.');
    const parsed = JSON.parse(candidate.slice(sIdx, eIdx + 1)) as { steps?: Array<{ title?: unknown; verificationType?: unknown }> };
    const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
    const allowedVTypes = new Set<MissionVerificationType>([
      'code_check', 'file_check', 'browser_check', 'http_check', 'analysis_check', 'manual_approval',
    ]);
    const valid = rawSteps
      .filter((s) => typeof s?.title === 'string' && s.title.trim().length >= 5)
      .slice(0, 4)
      .map((s, idx): MissionPlanStep => {
        const title = String(s.title).trim().slice(0, 120);
        const risky = detectIrreversibleExternalAction(title).risky;
        const vtRaw = String(s.verificationType ?? 'analysis_check') as MissionVerificationType;
        const verificationType = risky ? 'manual_approval' : allowedVTypes.has(vtRaw) ? vtRaw : inferVerificationType(title, hasUrl);
        return {
          id: `step-${idx + 1}`,
          title,
          verificationType,
          status: 'pending',
          attempts: 0,
          maxAttempts: MAX_STEP_ATTEMPTS,
          ...(risky ? { requiresApproval: true } : {}),
        };
      });
    if (valid.length >= 2) {
      return { plan: valid, provider: llm.provider, modelId: llm.modelId, tokensUsed: llm.tokensUsed };
    }
  } catch {
    /* Fallback to deterministic plan below when LLM planning fails */
  }
  return { plan: buildInitialMissionPlan(mission), tokensUsed: 0 };
}

export function buildRetryContextForStep(
  mission: PersistentMissionRecord,
  step: MissionPlanStep,
): string {
  const errors = (mission.checkpoint.errorHistory ?? [])
    .filter((e) => e.stepId === step.id)
    .slice(-3);
  const lessons = (mission.checkpoint.lessonsLearned ?? []).slice(-5);
  if (errors.length === 0 && lessons.length === 0) return '';

  const lines: string[] = [];
  if (errors.length > 0) {
    lines.push('Poprzednie nieudane próby dla tego kroku:');
    for (const e of errors) {
      lines.push(`- Próba #${e.attempt}: ${redactMissionText(e.error)}`);
    }
  }
  if (lessons.length > 0) {
    lines.push('Zapamiętane lekcje z misji:');
    for (const l of lessons) {
      lines.push(`- ${redactMissionText(l)}`);
    }
  }
  return lines.join('\n');
}

function appendLesson(existing: string[] | undefined, lesson: string): string[] {
  const cleaned = redactMissionText(lesson).trim().slice(0, 220);
  const list = [...(existing ?? [])];
  if (!cleaned || list.includes(cleaned)) return list.slice(-20);
  list.push(cleaned);
  return list.slice(-20);
}

export function recordStepFailure(
  checkpoint: MissionCheckpoint,
  stepId: string,
  rawError: string,
  nowIso: string,
): { checkpoint: MissionCheckpoint; stepBlocked: boolean; stepTitle: string } {
  const safeError = redactMissionText(rawError).slice(0, 300) || 'Nieznany błąd weryfikacji';
  let stepBlocked = false;
  let stepTitle = stepId;
  let attemptNum = 1;

  const plan = (checkpoint.plan ?? []).map((step) => {
    if (step.id !== stepId) return step;
    stepTitle = step.title;
    attemptNum = step.attempts + 1;
    const maxAttempts = step.maxAttempts || MAX_STEP_ATTEMPTS;
    if (attemptNum >= maxAttempts) {
      stepBlocked = true;
      return { ...step, attempts: attemptNum, status: 'blocked' as const, lastError: safeError };
    }
    return { ...step, attempts: attemptNum, status: 'pending' as const, lastError: safeError };
  });

  const entry: MissionErrorEntry = {
    stepId,
    stepTitle,
    attempt: attemptNum,
    at: nowIso,
    error: safeError,
  };
  const errorHistory = [...(checkpoint.errorHistory ?? []), entry].slice(-30);
  const lesson = stepBlocked
    ? `Krok „${stepTitle.slice(0, 60)}” zablokowany po ${attemptNum} próbach: ${safeError}`
    : `Unikaj powtórzenia błędu w „${stepTitle.slice(0, 60)}” (próba #${attemptNum}): ${safeError}`;

  return {
    stepBlocked,
    stepTitle,
    checkpoint: {
      ...checkpoint,
      plan,
      errorHistory,
      lessonsLearned: appendLesson(checkpoint.lessonsLearned, lesson),
      currentStepId: stepBlocked ? undefined : stepId,
    },
  };
}

export function recordStepSuccess(
  checkpoint: MissionCheckpoint,
  stepId: string,
  rawEvidence: string,
  nowIso: string,
): { checkpoint: MissionCheckpoint; selfCorrected: boolean; stepTitle: string } {
  const safeEvidence = redactMissionText(rawEvidence).slice(0, 320);
  let selfCorrected = false;
  let stepTitle = stepId;

  const plan = (checkpoint.plan ?? []).map((step) => {
    if (step.id !== stepId) return step;
    stepTitle = step.title;
    const attempts = step.attempts + 1;
    selfCorrected = attempts > 1;
    return {
      ...step,
      attempts,
      status: 'passed' as const,
      selfCorrected,
      evidence: safeEvidence,
      lastError: undefined,
      completedAt: nowIso,
    };
  });

  const lessonsLearned = selfCorrected
    ? appendLesson(
      checkpoint.lessonsLearned,
      `Samo-naprawa udana dla „${stepTitle.slice(0, 60)}” — poprzednie błędy zostały wyeliminowane.`,
    )
    : checkpoint.lessonsLearned;

  return {
    selfCorrected,
    stepTitle,
    checkpoint: {
      ...checkpoint,
      plan,
      lessonsLearned,
      currentStepId: undefined,
    },
  };
}
