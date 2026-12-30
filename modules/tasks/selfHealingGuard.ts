export type ErrorCategory =
  | 'INFRA_PROVIDER'
  | 'AUTH_QUOTA'
  | 'PERMISSION_BLOCKED'
  | 'CANCELLED'
  | 'CODE_OR_TOOL'
  | 'CONFIG'
  | 'UNKNOWN';

export interface SelfHealPolicyDecision {
  allowed: boolean;
  requiresApproval: boolean;
  category: ErrorCategory;
  reason: string;
}

const RESTRICTED_AREAS = new Set([
  'security',
  'permissions',
  'emergency_stop',
  'self_healing_guard',
  'secrets',
  'destructive_migration',
  'architecture_high_risk',
]);

export function classifyErrorCategory(errorText: string): ErrorCategory {
  const msg = (errorText || '').trim();
  if (!msg) return 'UNKNOWN';
  if (/\b(emergency\s*stop|cancelled|canceled|aborted by user|user rejected|user reclaimed)\b/i.test(msg)) {
    return 'CANCELLED';
  }
  if (/\b(401|403|402|unauthorized|forbidden|invalid api key|insufficient credits|quota exceeded|billing|rate limit|429)\b/i.test(msg)) {
    return 'AUTH_QUOTA';
  }
  if (/\b(permission denied|access denied|eprem|eacces|blocked by|gui_permission_declined|file_conflict|ssrf blocked)\b/i.test(msg)) {
    return 'PERMISSION_BLOCKED';
  }
  if (/\b(500|502|503|504|529|econnreset|econnrefused|enotfound|etimedout|network error|temporarily unavailable|desk_mcp_disconnected|chrome_cdp_disconnected|chrome_profile_locked|provider timeout|timed out)\b/i.test(msg)) {
    return 'INFRA_PROVIDER';
  }
  if (/\b(missing env|not configured|not installed|executable not found|no primary or fallback models|invalid configuration)\b/i.test(msg)) {
    return 'CONFIG';
  }
  if (/\b(syntaxerror|typeerror|referenceerror|invalid_tool_arguments|schema validation failed|exit code [1-9]|test failed|assertionerror|build failed)\b/i.test(msg)) {
    return 'CODE_OR_TOOL';
  }
  return 'UNKNOWN';
}

export function evaluateSelfHealPolicy(opts: {
  category: ErrorCategory;
  attemptCount: number;
  maxAttempts: number;
  touchesRestrictedArea?: string[];
}): SelfHealPolicyDecision {
  const restrictedHit = (opts.touchesRestrictedArea ?? []).find((area) => RESTRICTED_AREAS.has(area.toLowerCase()));
  if (restrictedHit) {
    return {
      allowed: false,
      requiresApproval: true,
      category: opts.category,
      reason: `Change touches restricted area "${restrictedHit}"; explicit user approval is required.`,
    };
  }
  if (opts.attemptCount >= opts.maxAttempts) {
    return {
      allowed: false,
      requiresApproval: false,
      category: opts.category,
      reason: `Self-healing attempt budget exhausted (${opts.attemptCount}/${opts.maxAttempts}).`,
    };
  }
  if (opts.category === 'CANCELLED') {
    return {
      allowed: false,
      requiresApproval: false,
      category: opts.category,
      reason: 'Task was cancelled or Emergency Stop is active; automatic healing is forbidden.',
    };
  }
  if (opts.category === 'AUTH_QUOTA' || opts.category === 'INFRA_PROVIDER') {
    return {
      allowed: false,
      requiresApproval: false,
      category: opts.category,
      reason: `Failure category ${opts.category} is external/infrastructure; automatic code or plan healing is disabled.`,
    };
  }
  if (opts.category === 'PERMISSION_BLOCKED') {
    return {
      allowed: false,
      requiresApproval: true,
      category: opts.category,
      reason: 'Operation was blocked by permissions or access controls; user approval or permission update is required.',
    };
  }
  if (opts.category === 'CODE_OR_TOOL' || opts.category === 'CONFIG' || opts.category === 'UNKNOWN') {
    return {
      allowed: true,
      requiresApproval: false,
      category: opts.category,
      reason: `Bounded recovery allowed for ${opts.category} (attempt ${opts.attemptCount + 1}/${opts.maxAttempts}).`,
    };
  }
  return {
    allowed: false,
    requiresApproval: true,
    category: opts.category,
    reason: 'Self-healing denied by default policy.',
  };
}


