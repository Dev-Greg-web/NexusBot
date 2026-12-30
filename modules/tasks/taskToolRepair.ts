import { parseComputerToolCallsDetailed, type ComputerToolParseResult } from '../computer-use/computerUseToolCalls.ts';
import type { NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { buildComputerToolRepairPrompt } from '../computer-use/computerToolParseDiagnostics.ts';
import { sanitizeDsmlForRepairHistory } from '../computer-use/dsmlDetection.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { withActiveModel } from '../computer-use/workflowContinuation.ts';
import { routeChatStream, type RouteRequest } from '../router/router.ts';
import type { ProviderId } from '../../shared/contracts/types.ts';

export async function attemptSingleToolArgRepair(opts: {
  routeConfig: Omit<RouteRequest, 'messages'>;
  messages: RouteRequest['messages'];
  rawOutput: string;
  parsed: ComputerToolParseResult;
  availableTools: NormalizedComputerTool[];
  knownTools: ReadonlySet<string>;
  providerId?: ProviderId;
  modelId?: string;
  signal: AbortSignal;
  onFallback?: (info: { fromModel: string; toModel: string; provider: ProviderId; reason: string }) => void;
}): Promise<{
  output: string;
  parsed: ComputerToolParseResult;
  providerId?: ProviderId;
  modelId?: string;
  repaired: boolean;
  errorMessage?: string;
}> {
  const { parsed, availableTools, knownTools, signal } = opts;
  if (!parsed.errors.length || !parsed.hasToolSyntax || killSwitch.isStopped() || signal.aborted) {
    return { output: opts.rawOutput, parsed, providerId: opts.providerId, modelId: opts.modelId, repaired: false };
  }
  const budget = opts.routeConfig.recoveryBudget;
  if (!budget || budget.used >= budget.max) {
    return { output: opts.rawOutput, parsed, providerId: opts.providerId, modelId: opts.modelId, repaired: false };
  }

  const availableToolNames = [...knownTools].sort();

  const runRepairAttempt = async (
    targetProvider: ProviderId | undefined,
    targetModelId: string | undefined,
    rawAssistantOutput: string,
    currentParsed: ComputerToolParseResult,
    isolateTarget: boolean,
  ) => {
    budget.used += 1;
    const failedSchema = currentParsed.failedToolName
      ? availableTools.find((t) => t.name === currentParsed.failedToolName)?.inputSchema
      : undefined;
    const repairPrompt = buildComputerToolRepairPrompt(currentParsed, budget.used, failedSchema, {
      maxAttempts: budget.max,
      availableToolNames,
    });
    const safeAssistantContent = currentParsed.dsmlSyntaxDetected
      ? sanitizeDsmlForRepairHistory(rawAssistantOutput)
      : rawAssistantOutput;

    const targetRouteConfig: Omit<RouteRequest, 'messages'> =
      isolateTarget && targetProvider && targetModelId
        ? {
            ...opts.routeConfig,
            mode: 'manual',
            primary: { provider: targetProvider, modelId: targetModelId },
            fallbacks: [],
          }
        : withActiveModel(opts.routeConfig, targetProvider, targetModelId);

    let nextProvider = targetProvider;
    let nextModelId = targetModelId;
    let repairRaw = '';
    let streamError: string | undefined;

    await routeChatStream(
      {
        ...targetRouteConfig,
        messages: [
          ...opts.messages,
          { role: 'assistant', content: safeAssistantContent },
          { role: 'user', content: repairPrompt },
        ],
      },
      (ev) => {
        if (ev.type === 'meta') { nextProvider = ev.provider; nextModelId = ev.modelId; }
        else if (ev.type === 'delta') repairRaw = ev.replace ? ev.text : repairRaw + ev.text;
        else if (ev.type === 'error') streamError = ev.message;
      },
      signal,
    );

    if (killSwitch.isStopped() || signal.aborted || streamError) {
      return {
        output: rawAssistantOutput,
        parsed: currentParsed,
        providerId: nextProvider,
        modelId: nextModelId,
        repaired: false,
        errorMessage: streamError,
      };
    }

    const retried = parseComputerToolCallsDetailed(repairRaw, knownTools);
    if (retried.errors.length === 0 && retried.calls.length > 0) {
      return { output: repairRaw, parsed: retried, providerId: nextProvider, modelId: nextModelId, repaired: true };
    }

    return {
      output: repairRaw.trim() === rawAssistantOutput.trim()
        ? rawAssistantOutput
        : (retried.hasToolSyntax ? repairRaw : rawAssistantOutput),
      parsed: retried.hasToolSyntax ? retried : currentParsed,
      providerId: nextProvider,
      modelId: nextModelId,
      repaired: false,
    };
  };

  const first = await runRepairAttempt(opts.providerId, opts.modelId, opts.rawOutput, parsed, false);
  if (first.repaired || killSwitch.isStopped() || signal.aborted || first.errorMessage) {
    return first;
  }

  const dsmlInvolved = Boolean(parsed.dsmlSyntaxDetected || first.parsed.dsmlSyntaxDetected);
  if (dsmlInvolved && opts.routeConfig.mode !== 'manual' && budget.used < budget.max) {
    const activeProvider = first.providerId ?? opts.providerId;
    const activeModelId = first.modelId ?? opts.modelId;
    const candidates = [
      ...(opts.routeConfig.fallbacks ?? []),
      ...(opts.routeConfig.primary ? [opts.routeConfig.primary] : []),
    ];
    const fb = candidates.find(
      (c) => c && c.provider && c.modelId && !(c.provider === activeProvider && c.modelId === activeModelId),
    );
    if (fb) {
      opts.onFallback?.({
        fromModel: `${activeProvider ?? 'unknown'} / ${activeModelId ?? 'unknown'}`,
        toModel: `${fb.provider} / ${fb.modelId}`,
        provider: fb.provider,
        reason: 'DSML syntax repair fallback',
      });
      return runRepairAttempt(fb.provider, fb.modelId, first.output || opts.rawOutput, first.parsed, true);
    }
  }

  return first;
}


