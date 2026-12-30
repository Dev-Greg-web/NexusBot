const SENSITIVE_KEY_PATTERN =
  /pass(word|wd)?|secret|token|api[-_]?key|auth(orization)?|cookie|session[-_]?id|pin|otp|cvv|credential|private[-_]?key/i;

const SECRET_VALUE_PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9_-]{12,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /ghp_[A-Za-z0-9]{20,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /xox[baprs]-[0-9A-Za-z-]+/g,
];

const TEXT_REDACTED_TOOLS = new Set(['computer_type', 'computer_set_value']);

function redactStringSecrets(value: string): string {
  let result = value;
  for (const pattern of SECRET_VALUE_PATTERNS) {
    result = result.replace(pattern, '[REDACTED]');
  }
  return result;
}

function redactValue(value: unknown, parentTool: string | null, depth: number): unknown {
  if (depth > 8 || value === null || value === undefined) return value;
  if (typeof value === 'string') return redactStringSecrets(value);
  if (typeof value !== 'object') return value;

  if (Array.isArray(value)) {
    return value.map((item) => {
      if (parentTool === 'computer_batch' && item && typeof item === 'object' && !Array.isArray(item)) {
        const step = item as Record<string, unknown>;
        const stepTool = typeof step.tool === 'string' ? step.tool : '';
        const stepArgs =
          step.args && typeof step.args === 'object' && !Array.isArray(step.args)
            ? redactComputerUseArgs(stepTool, step.args as Record<string, unknown>, depth + 1)
            : redactValue(step.args, stepTool || null, depth + 1);
        return { ...step, args: stepArgs };
      }
      return redactValue(item, parentTool, depth + 1);
    });
  }

  const out: Record<string, unknown> = {};
  for (const [key, rawVal] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[REDACTED]';
      continue;
    }
    if (parentTool && TEXT_REDACTED_TOOLS.has(parentTool) && (key === 'text' || key === 'value') && typeof rawVal === 'string') {
      out[key] = `[REDACTED len=${rawVal.length}]`;
      continue;
    }
    out[key] = redactValue(rawVal, key === 'steps' ? parentTool : null, depth + 1);
  }
  return out;
}

export function redactComputerUseArgs(
  toolName: string,
  args: Record<string, unknown>,
  depth = 0,
): Record<string, unknown> {
  if (!args || typeof args !== 'object') return {};
  return redactValue(args, toolName, depth) as Record<string, unknown>;
}
