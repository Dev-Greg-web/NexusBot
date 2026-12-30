import { DEFAULT_ACTIVE_GEMINI_MODEL } from '../../shared/providers/deprecatedModels.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';
import { routeChatStream, type ModelRef } from '../router/router.ts';
import { redactMissionText } from './persistentMissionTypes.ts';

export interface MissionLlmRequest {
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  temperature?: number;
  agentId?: string;
  taskId?: string;
}

export interface MissionLlmResponse {
  text: string;
  provider: string;
  modelId: string;
  tokensUsed: number;
  promptChars: number;
  outputChars: number;
}

export type MissionLlmFn = (req: MissionLlmRequest) => Promise<MissionLlmResponse>;

let testOverrideLlm: MissionLlmFn | null = null;

export function setMissionLlmOverrideForTest(fn: MissionLlmFn | null): void {
  testOverrideLlm = fn;
}

export function buildMissionModelChain(): { primary: ModelRef; fallbacks: ModelRef[] } {
  const candidates: ModelRef[] = [
    { provider: 'gemini' as ProviderId, modelId: DEFAULT_ACTIVE_GEMINI_MODEL },
    { provider: 'groq' as ProviderId, modelId: 'openai/gpt-oss-120b' },
    { provider: 'openrouter' as ProviderId, modelId: 'openrouter/auto' },
    { provider: 'openrouter' as ProviderId, modelId: 'openrouter/free' },
    { provider: 'antigravity' as ProviderId, modelId: 'gemini-4-hydrogen-medium' },
    { provider: 'ollama' as ProviderId, modelId: 'qwen3:4b' },
  ];
  const [primary, ...fallbacks] = candidates;
  return { primary, fallbacks };
}

export function estimateTokens(promptChars: number, outputChars: number): number {
  return Math.max(1, Math.ceil((promptChars + outputChars) / 3.5));
}

export async function runMissionLlm(req: MissionLlmRequest): Promise<MissionLlmResponse> {
  if (testOverrideLlm) {
    return testOverrideLlm(req);
  }

  const promptChars = req.systemPrompt.length + req.userPrompt.length;
  const { primary, fallbacks } = buildMissionModelChain();
  let text = '';
  let provider = primary.provider;
  let modelId = primary.modelId;
  let usageTotal = 0;
  let errorMessage = '';

  await routeChatStream(
    {
      botId: req.agentId || 'nexus-orchestrator',
      botName: 'PERSISTENT Mission',
      mode: 'auto_fallback',
      primary,
      fallbacks,
      freePoolIds: [],
      useOpenRouterFreeAuto: true,
      taskId: req.taskId,
      params: {
        temperature: req.temperature ?? 0.35,
        maxTokens: req.maxTokens ?? 2048,
        effort: 'medium',
      },
      messages: [
        { role: 'system', content: redactMissionText(req.systemPrompt) },
        { role: 'user', content: redactMissionText(req.userPrompt) },
      ],
    },
    (ev) => {
      if (ev.type === 'meta') {
        provider = ev.provider;
        modelId = ev.modelId;
      } else if (ev.type === 'delta') {
        text = ev.replace ? ev.text : text + ev.text;
      } else if (ev.type === 'done') {
        provider = ev.provider;
        modelId = ev.modelId;
        if (ev.usage?.totalTokens && ev.usage.totalTokens > 0) {
          usageTotal = ev.usage.totalTokens;
        }
      } else if (ev.type === 'error') {
        errorMessage = ev.message;
      }
    },
  );

  const cleaned = redactMissionText(text).trim();
  if (!cleaned) {
    throw new Error(errorMessage || 'Model AI zwrócił pustą odpowiedź.');
  }
  const outputChars = cleaned.length;
  const tokensUsed = usageTotal > 0 ? usageTotal : estimateTokens(promptChars, outputChars);
  return { text: cleaned, provider, modelId, tokensUsed, promptChars, outputChars };
}
