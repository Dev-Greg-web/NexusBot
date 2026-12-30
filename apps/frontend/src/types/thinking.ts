export type ThinkingStepKind = 'thought' | 'tool_call' | 'tool_error';

export interface ThinkingStep {
  id: string;
  kind: ThinkingStepKind;
  text: string;
  title?: string;
  status?: 'pending' | 'done' | 'error';
  errorDetails?: string;
  timestamp?: number;
  toolId?: string;
  reason?: string;
  startedAt?: number;
  verified?: boolean;
  resultSummary?: string;
}

interface MessageWithOptionalThinking {
  id: string;
  steps?: ThinkingStep[];
  reasoning_content?: string;
  thoughts?: string;
}

export function resolveMessageThinkingSteps(msg: MessageWithOptionalThinking): ThinkingStep[] {
  if (Array.isArray(msg.steps) && msg.steps.length > 0) {
    return msg.steps;
  }
  const thoughtText = (msg.reasoning_content || msg.thoughts || '').trim();
  if (thoughtText) {
    return [
      {
        id: `${msg.id}-thought`,
        kind: 'thought',
        text: thoughtText,
      },
    ];
  }
  return [];
}
