import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { routeChatStream, type RouteRequest } from '../router/router.ts';
import type { ToolRoutingPlan } from '../tools/universalToolRouter.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';
import {
  agentHasAnyComputerPermission,
  parseComputerToolCallsDetailed,
  type ComputerToolParseResult,
} from './computerUseToolCalls.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { isWeakToolCallModel } from '../router/modelSuitability.ts';

export const MAX_PROSE_CONTINUATIONS = 2;

const EXECUTABLE_TOOL_IDS = new Set([
  'presentation',
  'computer_use',
  'terminal',
  'code_runner',
  'notebooklm',
  'gemini',
  'video_editing',
  'davinci_resolve',
  'document',
  'filesystem',
]);

export interface ToolExecutionRequirement {
  required: boolean;
  requiredTools: string[];
  reason: string;
}

export function taskRequiresToolExecution(input: {
  agent: AgentRecord | null | undefined;
  explicitComputerUse?: boolean;
  routingPlan?: ToolRoutingPlan | null;
}): ToolExecutionRequirement {
  if (!input.agent || !agentHasAnyComputerPermission(input.agent)) {
    return { required: false, requiredTools: [], reason: 'no_computer_permission' };
  }
  const executableSteps = (input.routingPlan?.steps ?? [])
    .filter((step) => step.available && step.permitted && EXECUTABLE_TOOL_IDS.has(step.toolId) && step.toolId !== 'code_runner')
    .map((step) => step.toolId);

  if (input.explicitComputerUse) {
    const tools = Array.from(new Set(['computer_use', ...executableSteps]));
    return { required: true, requiredTools: tools, reason: 'explicit_computer_use' };
  }

  if (executableSteps.length > 0) {
    return { required: true, requiredTools: Array.from(new Set(executableSteps)), reason: 'routing_plan_requires_tool' };
  }

  return { required: false, requiredTools: [], reason: 'conversational_only' };
}

export function withActiveModel(
  routeConfig: Omit<RouteRequest, 'messages'>,
  provider?: ProviderId,
  modelId?: string,
): Omit<RouteRequest, 'messages'> {
  if (!provider || !modelId) return routeConfig;
  const sameAsPrimary =
    routeConfig.primary?.provider === provider &&
    routeConfig.primary?.modelId === modelId;
  if (sameAsPrimary) return routeConfig;
  if (isWeakToolCallModel(modelId) && routeConfig.primary && !isWeakToolCallModel(routeConfig.primary.modelId)) {
    return routeConfig;
  }
  return {
    ...routeConfig,
    primary: { provider, modelId },
    fallbacks: [
      ...(routeConfig.fallbacks ?? []).filter(
        (f) => !(f.provider === provider && f.modelId === modelId),
      ),
      ...(routeConfig.primary ? [routeConfig.primary] : []),
    ],
  };
}

export function buildContinuationPrompt(opts: {
  attempt: number;
  maxAttempts: number;
  requiredTools: string[];
  hasPriorToolResults?: boolean;
}): string {
  const toolHint = opts.requiredTools.includes('presentation')
    ? 'Aby utworzyć prezentację, wywołaj `<computer_tool name="presentation_create">{"outputPath":"...","spec":{...},"applyEffects":true}</computer_tool>`.'
    : opts.requiredTools.includes('document')
      ? 'Aby utworzyć dokument, wywołaj `<computer_tool name="doc_create">{"path":"...","theme":"auto","title":"...","sections":[...]}</computer_tool>` z rozbudowanymi sekcjami (>= 2 zdania).'
      : `Wywołaj odpowiednie zarejestrowane narzędzie z planu (${opts.requiredTools.join(', ')}) jako \`<computer_tool name="EXACT_NAME">{"key":"value"}</computer_tool>\`.`;
  return [
    `WORKFLOW_CONTINUATION (próba ${opts.attempt}/${opts.maxAttempts}): Twoja poprzednia odpowiedź zawierała wyłącznie tekst i NIE wykonała żadnego narzędzia.`,
    'Nie kończ na planowaniu ani zapowiedzi działania. Kontynuuj realizację aktywnego zadania w oparciu o dotychczasowy kontekst rozmowy, plan i wyniki researchu.',
    toolHint,
    opts.hasPriorToolResults
      ? 'Nie powtarzaj już wykonanych kroków ani narzędzi.'
      : 'Nie zmyślaj wyników ani nie oznaczaj zadania jako ukończone bez faktycznego wywołania i weryfikacji narzędzia.',
    'Zwróć wyłącznie poprawne wywołanie `<computer_tool ... />` z kompaktowym, poprawnym JSON-em.',
  ].join('\n');
}

export type ContinuationOutcome =
  | {
      status: 'tool_calls';
      rawText: string;
      parsed: ComputerToolParseResult;
      attempts: number;
      activeProvider?: ProviderId;
      activeModelId?: string;
    }
  | {
      status: 'invalid_tool_args';
      rawText: string;
      parsed: ComputerToolParseResult;
      attempts: number;
      activeProvider?: ProviderId;
      activeModelId?: string;
    }
  | {
      status: 'no_result';
      rawText: string;
      parsed: ComputerToolParseResult;
      attempts: number;
      activeProvider?: ProviderId;
      activeModelId?: string;
      reason: string;
    }
  | {
      status: 'stopped';
      rawText: string;
      attempts: number;
      activeProvider?: ProviderId;
      activeModelId?: string;
      reason: string;
    }
  | {
      status: 'error';
      rawText: string;
      attempts: number;
      activeProvider?: ProviderId;
      activeModelId?: string;
      reason: string;
    };

export async function continueProseOnlyWorkflow(opts: {
  routeConfig: Omit<RouteRequest, 'messages'>;
  messages: RouteRequest['messages'];
  initialRawText: string;
  requiredTools: string[];
  knownTools: ReadonlySet<string>;
  activeProvider?: ProviderId;
  activeModelId?: string;
  maxAttempts?: number;
  hasPriorToolResults?: boolean;
  onAttempt?: (attempt: number, maxAttempts: number, provider?: ProviderId, modelId?: string) => void;
  signal?: AbortSignal;
}): Promise<ContinuationOutcome> {
  const maxAttempts = Math.max(1, opts.maxAttempts ?? MAX_PROSE_CONTINUATIONS);
  const loopSignal = killSwitch.combineSignal(opts.signal);
  let activeProvider = opts.activeProvider;
  let activeModelId = opts.activeModelId;
  let lastRawText = opts.initialRawText;
  let lastParsed: ComputerToolParseResult = { calls: [], errors: [], hasToolSyntax: false };
  const conversation: RouteRequest['messages'] = [...opts.messages];

  const excludedModels = new Set<string>();
  const initialWeak = Boolean(activeProvider && activeModelId && isWeakToolCallModel(activeModelId));
  if (initialWeak && activeProvider && activeModelId) {
    excludedModels.add(`${activeProvider}:${activeModelId}`);
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (killSwitch.isStopped() || loopSignal.aborted) {
      return {
        status: 'stopped',
        rawText: lastRawText,
        attempts: attempt - 1,
        activeProvider,
        activeModelId,
        reason: killSwitch.isStopped()
          ? 'Emergency Stop activated during workflow continuation.'
          : 'Request aborted during workflow continuation.',
      };
    }

    const activeIsExcluded = Boolean(activeProvider && activeModelId && excludedModels.has(`${activeProvider}:${activeModelId}`));
    const activeRoute = activeIsExcluded
      ? { ...opts.routeConfig, excludeModelKeys: Array.from(excludedModels) }
      : { ...withActiveModel(opts.routeConfig, activeProvider, activeModelId), excludeModelKeys: Array.from(excludedModels) };
    opts.onAttempt?.(attempt, maxAttempts, activeIsExcluded ? undefined : activeProvider, activeIsExcluded ? undefined : activeModelId);

    conversation.push({ role: 'assistant', content: lastRawText });
    conversation.push({
      role: 'user',
      content: buildContinuationPrompt({
        attempt,
        maxAttempts,
        requiredTools: opts.requiredTools,
        hasPriorToolResults: opts.hasPriorToolResults,
      }),
    });

    let retryRaw = '';
    let turnError: string | undefined;
    let usedProvider: ProviderId | undefined;
    let usedModelId: string | undefined;
    await routeChatStream(
      { ...activeRoute, messages: conversation },
      (ev) => {
        if (ev.type === 'meta') {
          usedProvider = ev.provider;
          usedModelId = ev.modelId;
          activeProvider = ev.provider;
          activeModelId = ev.modelId;
        } else if (ev.type === 'delta') {
          retryRaw = ev.replace ? ev.text : retryRaw + ev.text;
        } else if (ev.type === 'error') {
          turnError = ev.message;
        }
      },
      loopSignal,
    );

    if (killSwitch.isStopped() || loopSignal.aborted) {
      return {
        status: 'stopped',
        rawText: retryRaw || lastRawText,
        attempts: attempt,
        activeProvider,
        activeModelId,
        reason: killSwitch.isStopped()
          ? 'Emergency Stop activated during workflow continuation.'
          : 'Request aborted during workflow continuation.',
      };
    }

    if (turnError) {
      if (/exhausted or unsuitable|no remaining capable/i.test(turnError)) {
        const weakNote = initialWeak
          ? `Model "${opts.activeProvider}/${opts.activeModelId}" jest za słaby do złożonych wywołań narzędzi (${opts.requiredTools.join(', ')}), a brak innego dostępnego kandydata. Wybierz mocniejszy model (np. Gemini, większy model OpenRouter lub Antigravity).`
          : turnError;
        return {
          status: 'no_result',
          rawText: lastRawText,
          parsed: lastParsed,
          attempts: attempt,
          activeProvider: opts.activeProvider,
          activeModelId: opts.activeModelId,
          reason: weakNote,
        };
      }
      return { status: 'error', rawText: retryRaw, attempts: attempt, activeProvider, activeModelId, reason: turnError };
    }

    lastRawText = retryRaw;
    lastParsed = parseComputerToolCallsDetailed(retryRaw, opts.knownTools);

    if (lastParsed.calls.length > 0 && lastParsed.errors.length === 0) {
      return { status: 'tool_calls', rawText: retryRaw, parsed: lastParsed, attempts: attempt, activeProvider, activeModelId };
    }

    if (lastParsed.errors.length > 0 && lastParsed.hasToolSyntax) {
      return { status: 'invalid_tool_args', rawText: retryRaw, parsed: lastParsed, attempts: attempt, activeProvider, activeModelId };
    }

    // Prose-only again — wyklucz ten model przed kolejną próbą, aby przejść na silniejszego kandydata
    if (usedProvider && usedModelId) {
      excludedModels.add(`${usedProvider}:${usedModelId}`);
    }
  }

  return {
    status: 'no_result',
    rawText: lastRawText,
    parsed: lastParsed,
    attempts: maxAttempts,
    activeProvider,
    activeModelId,
    reason: `NO_RESULT: Model returned prose only without invoking required tool (${opts.requiredTools.join(', ')}) after ${maxAttempts} continuation attempt(s).`,
  };
}
