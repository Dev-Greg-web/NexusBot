import type { ThinkingStep } from '../types/thinking';

export interface NormalizedThinkingStep {
  id: string;
  number: number;
  kind: ThinkingStep['kind'];
  title: string;
  summary: string;
  details?: string;
  status: 'pending' | 'done' | 'error';
  toolId?: string;
  reason?: string;
  startedAt?: number;
  verified?: boolean;
  resultSummary?: string;
}

const ERROR_RE = /\b(error|exception|traceback|failed|failure|błąd|wyjątek|syntaxerror|typeerror|stderr|errno|exit code [1-9])\b/i;
const COMMAND_RE = /\b(run|running|execute|executing|command|bash|shell|npm|node|python|git|curl|pytest|vitest|uruchamiam|uruchomienie|polecenie)\b/i;
const VERIFY_RE = /\b(verify|verifying|check|checking|test|testing|confirm|assert|weryfikacja|sprawdzam|sprawdzenie|gotowe|ok)\b/i;
const NUMBERED_SPLIT_RE = /(?:^|\n)(?=\d{1,2}[.)]\s+)/;
const LOG_LINE_RE = /^(\s*(at |File "|Traceback|\$ |> |Error:|Exception:|npm ERR!|C:\\|\/[\w.-]+\/|[\w.-]+\.(ts|tsx|js|py|cjs):\d+))/i;

function inferTitle(step: ThinkingStep, text: string): string {
  if (step.title && step.title.trim()) return step.title.trim();
  if (step.kind === 'tool_error' || ERROR_RE.test(text)) return 'Błąd / korekta';
  if (step.kind === 'tool_call' || COMMAND_RE.test(text)) return 'Uruchomienie polecenia';
  if (VERIFY_RE.test(text)) return 'Weryfikacja';
  return 'Analiza';
}

function splitSummaryAndDetails(raw: string, existingDetails?: string): { summary: string; details?: string } {
  const lines = raw.trim().split('\n');
  const codeFenceMatch = raw.match(/```[\s\S]*?```/);
  if (codeFenceMatch && !existingDetails) {
    const summary = raw.replace(codeFenceMatch[0], '').trim() || 'Szczegóły techniczne';
    const details = codeFenceMatch[0].replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '').trim();
    return { summary, details };
  }

  const logStartIdx = lines.findIndex((l, idx) => idx > 0 && LOG_LINE_RE.test(l));
  if (logStartIdx > 0 && !existingDetails) {
    return {
      summary: lines.slice(0, logStartIdx).join('\n').trim(),
      details: lines.slice(logStartIdx).join('\n').trim(),
    };
  }

  if (existingDetails) {
    return { summary: raw.trim(), details: existingDetails.trim() };
  }

  if (lines.length > 4 || raw.length > 260) {
    return {
      summary: lines.slice(0, 2).join(' ').slice(0, 220).trim() + (raw.length > 220 ? '…' : ''),
      details: raw.trim(),
    };
  }

  return { summary: raw.trim() };
}

export function normalizeThinkingSteps(
  steps: ThinkingStep[],
  isStreaming: boolean,
): NormalizedThinkingStep[] {
  const out: NormalizedThinkingStep[] = [];

  for (const step of steps) {
    const raw = step.text.trim();
    if (!raw) continue;

    // Split long wall-of-text thought blocks that contain numbered steps
    const segments =
      step.kind === 'thought' && raw.length > 180 && /\n\d{1,2}[.)]\s+/.test(raw)
        ? raw.split(NUMBERED_SPLIT_RE).map((s) => s.replace(/^\d{1,2}[.)]\s+/, '').trim()).filter(Boolean)
        : [raw];

    segments.forEach((seg, segIdx) => {
      const { summary, details } = splitSummaryAndDetails(
        seg,
        segIdx === segments.length - 1 ? step.errorDetails : undefined,
      );
      const isErr = step.kind === 'tool_error' || ERROR_RE.test(summary);
      const title = inferTitle(step, summary);
      out.push({
        id: segments.length > 1 ? `${step.id}-${segIdx}` : step.id,
        number: out.length + 1,
        kind: isErr ? 'tool_error' : step.kind,
        title,
        summary,
        details,
        status: step.status ?? (isErr ? 'error' : 'done'),
        toolId: step.toolId,
        reason: step.reason,
        startedAt: step.startedAt ?? step.timestamp,
        verified: step.verified,
        resultSummary: step.resultSummary,
      });
    });
  }

  if (isStreaming && out.length > 0) {
    const last = out[out.length - 1];
    if (last.status === 'done' && last.kind !== 'tool_error') {
      last.status = 'pending';
    }
  }

  return out;
}
