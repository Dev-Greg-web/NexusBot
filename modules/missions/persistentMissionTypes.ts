export type PersistentExecutionMode = 'autonomous' | 'monitor' | 'supervised';

export type PersistentMissionStatus =
  | 'running'
  | 'paused'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type MissionStepStatus =
  | 'pending'
  | 'running'
  | 'passed'
  | 'blocked'
  | 'awaiting_approval';

export type MissionVerificationType =
  | 'code_check'
  | 'file_check'
  | 'browser_check'
  | 'http_check'
  | 'analysis_check'
  | 'manual_approval';

export interface MissionPlanStep {
  id: string;
  title: string;
  verificationType: MissionVerificationType;
  status: MissionStepStatus;
  attempts: number;
  maxAttempts: number;
  selfCorrected?: boolean;
  requiresApproval?: boolean;
  lastError?: string;
  evidence?: string;
  completedAt?: string;
}

export interface MissionErrorEntry {
  stepId: string;
  stepTitle: string;
  attempt: number;
  at: string;
  error: string;
}

export interface MissionHistoryEntry {
  iteration: number;
  at: string;
  summary: string;
  value?: string;
  stepId?: string;
  provider?: string;
  modelId?: string;
}

export interface MissionStepOutput {
  title: string;
  content: string;
  provider?: string;
  modelId?: string;
  tokensUsed?: number;
  at: string;
}

export interface MissionCheckpoint {
  history?: MissionHistoryEntry[];
  plan?: MissionPlanStep[];
  stepOutputs?: Record<string, MissionStepOutput>;
  lastProvider?: string;
  lastModelId?: string;
  currentStepId?: string;
  errorHistory?: MissionErrorEntry[];
  lessonsLearned?: string[];
  lastValue?: string;
  bestFinding?: string;
  approvedAction?: boolean;
  approvedStepIds?: string[];
  pendingReason?: string;
  pendingStepId?: string;
  noChangeStreak?: number;
  lastContentHash?: string;
  layer1Summary?: string;
  layer2Summary?: string;
  [key: string]: unknown;
}

export interface PersistentMissionRecord {
  id: string;
  title: string;
  goalPrompt: string;
  targetUrl: string | null;
  agentId: string;
  executionMode: PersistentExecutionMode;
  workspaceBranch: string | null;
  reportAssetId: string | null;
  status: PersistentMissionStatus;
  intervalMinutes: number;
  endsAt: string;
  maxIterations: number;
  tokenBudget: number;
  iterationCount: number;
  tokensUsed: number;
  safeMode: boolean;
  checkpoint: MissionCheckpoint;
  lastRunAt: string | null;
  nextRunAt: string;
  finalReport: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateMissionInput {
  title?: string;
  goalPrompt: string;
  targetUrl?: string | null;
  agentId?: string;
  executionMode?: PersistentExecutionMode;
  workspaceBranch?: string | null;
  intervalMinutes?: number;
  endsAt?: string;
  durationHours?: number;
  durationMinutes?: number;
  maxIterations?: number;
  tokenBudget?: number;
  safeMode?: boolean;
  now?: Date;
}

export function normalizeExecutionMode(val: unknown): PersistentExecutionMode {
  if (val === 'monitor' || val === 'supervised' || val === 'autonomous') return val;
  return 'autonomous';
}

const SECRET_PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9_-]{12,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /ghp_[A-Za-z0-9]{20,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /xox[baprs]-[A-Za-z0-9-]+/g,
  /postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/gi,
  /\b(?:api[_-]?key|password|secret|token)\s*[:=]\s*[^\s,;'"`]+/gi,
];

export function redactMissionText(text: string): string {
  if (!text) return text;
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match) => {
      if (/^(?:api[_-]?key|password|secret|token)\s*[:=]/i.test(match)) {
        const sepIdx = match.search(/[:=]/);
        return `${match.slice(0, sepIdx + 1)}[REDACTED]`;
      }
      if (/^postgres/i.test(match)) return 'postgresql://[REDACTED]@';
      return '[REDACTED]';
    });
  }
  return out;
}

const IRREVERSIBLE_PAYMENT_RE =
  /\b(kup\b|kupuj|sprzedaj|przelew|zapłać|płatnoś\w*|zainwestuj|prawdziw\w*\s+akcj\w*|buy\b|sell\b|transfer\b|purchase\b|place\s+order)\b/i;

const IRREVERSIBLE_EXTERNAL_MSG_RE =
  /\b(wyślij\s+(?:mail\w*|email\w*|e-mail\w*|wiadomoś\w*|sms\w*|przelew\w*)|send\s+(?:email|mail|message|sms))\b/i;

const IRREVERSIBLE_DELETE_RE =
  /\b(usuń\s+(?:data\/nexus\.db|nexus\.db|baz[eę]\w*|kont\w*|plik\w*\s+system\w*)|skasuj|rm\s+-rf|drop\s+table|delete\s+(?:nexus\.db|database|account|user\s+data))\b/i;

const LOCAL_MUTATING_RE =
  /\b(usuń\s+(?:plik|dan)|modify|write\s+file|zmodyfikuj|nadpisz|zaktualizuj\s+kod|refactor|refaktoryzuj)\b/i;

export function detectIrreversibleExternalAction(text: string): { risky: boolean; reason?: string } {
  if (!text) return { risky: false };
  if (IRREVERSIBLE_PAYMENT_RE.test(text)) {
    return {
      risky: true,
      reason: 'Wykryto potencjalną transakcję finansową lub handel prawdziwymi środkami — wymagane ręczne zatwierdzenie użytkownika.',
    };
  }
  if (IRREVERSIBLE_EXTERNAL_MSG_RE.test(text)) {
    return {
      risky: true,
      reason: 'Wykryto wysyłkę wiadomości/maila na zewnątrz — wymagane ręczne zatwierdzenie użytkownika.',
    };
  }
  if (IRREVERSIBLE_DELETE_RE.test(text)) {
    return {
      risky: true,
      reason: 'Wykryto destrukcyjne usuwanie danych bazy lub plików poza izolowanym obszarem roboczym — wymagane ręczne zatwierdzenie użytkownika.',
    };
  }
  return { risky: false };
}

export function detectMutatingMissionAction(text: string): boolean {
  return detectIrreversibleExternalAction(text).risky || LOCAL_MUTATING_RE.test(text);
}
