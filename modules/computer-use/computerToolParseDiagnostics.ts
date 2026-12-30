import type { ComputerToolParseResult } from './computerUseToolCalls.ts';

export function logInvalidAttributeDiagnostic(params: {
  parsed: ComputerToolParseResult; taskId: string; executionId: string;
  provider?: string; modelId?: string; finishReason?: string; retryAttempt?: number;
}): void {
  const detail = params.parsed.attributeError;
  if (!detail) return;
  console.warn('[computer-tool-parse-diagnostic]', {
    taskId: params.taskId, executionId: params.executionId, retryAttempt: params.retryAttempt, provider: params.provider, modelId: params.modelId,
    finishReason: params.finishReason, complete: params.finishReason !== 'length' && params.finishReason !== 'interrupted',
    type: detail.reason, tagName: detail.tagName, attributeNames: detail.attributeNames,
    missingAttributes: detail.missingAttributes, unsupportedAttributes: detail.unsupportedAttributes,
    position: detail.position, safeContext: detail.safeContext,
  });
}

export function buildComputerToolRepairPrompt(
  parsed: ComputerToolParseResult,
  attempt: number,
  toolSchema?: Record<string, unknown>,
  opts?: { maxAttempts?: number; availableToolNames?: string[] },
): string {
  const maxAttempts = opts?.maxAttempts ?? 2;
  const issue = parsed.dsmlSyntaxDetected
    ? 'Native DSML tool-call syntax (<|DSML|...> / <｜DSML｜...>) is NOT supported and was rejected without executing any tool.'
    : parsed.attributeError
      ? `The tag has ${parsed.attributeError.reason}; allowed attributes are only name and args. Missing: ${parsed.attributeError.missingAttributes.join(', ') || 'none'}. Unsupported: ${parsed.attributeError.unsupportedAttributes.join(', ') || 'none'}.`
      : parsed.errorDetail
        ? `The JSON arguments failed at stage "${parsed.errorStage ?? 'parse'}": ${parsed.errorDetail}.`
        : parsed.errors.join(' ');
  const availableBlock = opts?.availableToolNames?.length
    ? ` Available registered tools: ${opts.availableToolNames.slice(0, 60).join(', ')}.`
    : '';
  const schemaBlock = toolSchema ? ` Exact schema for "${parsed.failedToolName ?? 'tool'}": ${JSON.stringify(toolSchema)}.` : '';
  return `INVALID_TOOL_ARGUMENTS (repair ${attempt}/${maxAttempts}): ${issue}${availableBlock}${schemaBlock} Do NOT emit native DSML (<|DSML|...> / <｜DSML｜...>) or provider-native function calls. Return only a corrected Computer Use call using an exact registered tool name and its displayed schema. Canonical syntax: <computer_tool name="EXACT_REGISTERED_NAME">{"field":"value"}</computer_tool>. Put the JSON object in the tag body, not in an args attribute. Preserve the existing intended values; do not invent tools, schemas, or missing arguments, do not add attributes, and do not dispatch anything yourself.`;
}
