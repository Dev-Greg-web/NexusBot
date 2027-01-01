import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import type {
  ComputerUsePermission,
  ComputerUseSettings,
  NormalizedComputerTool,
} from '../../shared/contracts/computerUseTypes.ts';

import { classifyTool, resolveToolSource } from './computerUseToolClassification.ts';
export { classifyTool };

// Hard-blocked security violations in ALL modes (including FULL AUTONOMOUS)
export const HARD_BLOCKED_SECURITY_PATTERN =
  /(runas|-verb\s+runas|net\s+user|reg\s+delete\s+hklm|bcdedit|diskpart|format\s+[a-z]:|cipher\s+\/w|takeown|icacls\s+.*\/grant|sc\s+delete|consent\.exe|set-mppreference\s+.*-disable|disable-netfirewallrule|netsh\s+advfirewall\s+set\s+.*off|mimikatz|sekurlsa|lsass)/i;

// Consequential boundary actions that still ask for approval in FULL AUTONOMOUS
const CONSEQUENTIAL_INSTALLER_PATTERN =
  /\b(msiexec|setup\.exe|install(er)?\.exe|winget\s+install|choco\s+install|scoop\s+install)\b/i;

const CONSEQUENTIAL_FINANCIAL_PATTERN =
  /\b(checkout|place\s+order|complete\s+purchase|confirm\s+payment|wire\s+transfer)\b/i;

export function isSecurityViolation(args: Record<string, unknown>): boolean {
  return HARD_BLOCKED_SECURITY_PATTERN.test(JSON.stringify(args));
}

export function isConsequentialAction(tool: NormalizedComputerTool, args: Record<string, unknown>): {
  consequential: boolean;
  reason?: string;
} {
  const serialized = JSON.stringify(args);
  if (tool.name === 'computer_launch') {
    const target = String(args.path ?? '');
    if (CONSEQUENTIAL_INSTALLER_PATTERN.test(target) || CONSEQUENTIAL_INSTALLER_PATTERN.test(serialized)) {
      return { consequential: true, reason: `Installing software (${target}) requires confirmation.` };
    }
  }
  if (tool.name === 'shell_exec' && CONSEQUENTIAL_INSTALLER_PATTERN.test(String(args.command ?? ''))) {
    return { consequential: true, reason: 'Installing software via terminal requires confirmation.' };
  }
  if (tool.name === 'fs_write_file' && args.overwriteProtected === true) {
    return { consequential: true, reason: 'Overwriting a protected file requires confirmation.' };
  }
  if (CONSEQUENTIAL_FINANCIAL_PATTERN.test(serialized)) {
    return { consequential: true, reason: 'Action appears to involve a financial transaction.' };
  }
  return { consequential: false };
}

export function isSensitiveInvocation(tool: NormalizedComputerTool, args: Record<string, unknown>): {
  sensitive: boolean;
  reason?: string;
} {
  const cons = isConsequentialAction(tool, args);
  if (cons.consequential) return { sensitive: true, reason: cons.reason };

  if (tool.sensitive) {
    if (tool.name === 'computer_close_window' && args.force === true) {
      return { sensitive: true, reason: 'Force-closing a window may discard unsaved data.' };
    }
    if (tool.name === 'computer_launch') {
      return { sensitive: true, reason: `Launching application "${String(args.path ?? '')}" requires confirmation.` };
    }
    if (tool.name === 'fs_delete') {
      return { sensitive: true, reason: `Deleting "${String(args.path ?? '')}" is destructive.` };
    }
    return { sensitive: true, reason: `Tool "${tool.name}" is classified as sensitive.` };
  }
  return { sensitive: false };
}

export function hasAgentPermission(
  agent: AgentRecord | null | undefined,
  perm: ComputerUsePermission,
  settings?: Pick<ComputerUseSettings, 'agentAuthScope'>,
): boolean {
  if (!agent) return false;
  const scope = settings?.agentAuthScope ?? 'selected';
  const isOrchestrator = agent.id === 'nexus-orchestrator' || agent.isSystem === true || agent.role === 'system_orchestrator';

  if (perm === 'computer.files.delete' || perm === 'computer.terminal') {
    return agent.permissions?.[perm] === true;
  }
  if (scope === 'orchestrator_only') {
    return isOrchestrator && agent.permissions?.[perm] === true;
  }
  if (scope === 'all_agents') {
    // All existing & future agents are authorized unless explicitly revoked (false)
    return agent.permissions?.[perm] !== false;
  }
  return agent.permissions?.[perm] === true;
}

export interface AccessDecision {
  decision: 'allow' | 'require_approval' | 'deny';
  reason?: string;
  sensitive: boolean;
}

export function evaluateAccess(params: {
  agent: AgentRecord | null | undefined;
  tool: NormalizedComputerTool;
  args: Record<string, unknown>;
  settings: ComputerUseSettings;
  emergencyStopped: boolean;
  paused: boolean;
  userApproved?: boolean;
}): AccessDecision {
  const { agent, tool, args, settings, emergencyStopped, paused, userApproved } = params;

  if (emergencyStopped) {
    return {
      decision: 'deny',
      reason: 'Emergency Stop is active. Reset Emergency Stop before executing any computer actions.',
      sensitive: false,
    };
  }
  if (paused && tool.mutating) {
    return {
      decision: 'deny',
      reason: 'Computer Use session is paused.',
      sensitive: false,
    };
  }

  if (tool.source === 'local_shell' && !settings.terminalEnabled) {
    return {
      decision: 'deny',
      reason: 'Terminal execution is disabled in Computer Use settings.',
      sensitive: false,
    };
  }

  if (isSecurityViolation(args)) {
    return {
      decision: 'deny',
      reason: 'Blocked: NEXUS never bypasses Windows UAC, disables security protections, extracts credentials, or executes destructive OS commands.',
      sensitive: true,
    };
  }

  // Inspect sub-steps inside computer_batch so it cannot bypass per-tool permissions or security checks.
  if (tool.name === 'computer_batch' && Array.isArray(args.steps)) {
    let requiresApprovalReason: string | undefined;
    let batchSensitive = false;
    for (const rawStep of args.steps) {
      if (!rawStep || typeof rawStep !== 'object') continue;
      const step = rawStep as { tool?: unknown; args?: unknown };
      const stepToolName = typeof step.tool === 'string' ? step.tool : '';
      const stepArgs = step.args && typeof step.args === 'object' ? (step.args as Record<string, unknown>) : {};
      if (!stepToolName) continue;
      if (stepToolName === 'computer_batch') {
        return { decision: 'deny', reason: 'Nested computer_batch calls are not allowed.', sensitive: true };
      }
      const stepClass = classifyTool(stepToolName);
      const stepTool: NormalizedComputerTool = {
        name: stepToolName,
        source: resolveToolSource(stepToolName),
        title: stepToolName,
        description: stepToolName,
        inputSchema: {},
        requiredPermission: stepClass.requiredPermission,
        mutating: stepClass.mutating,
        sensitive: stepClass.sensitive,
      };
      const subDecision = evaluateAccess({
        agent,
        tool: stepTool,
        args: stepArgs,
        settings,
        emergencyStopped,
        paused,
        userApproved,
      });
      if (subDecision.decision === 'deny') {
        return { decision: 'deny', reason: `Batch step "${stepToolName}" denied: ${subDecision.reason}`, sensitive: subDecision.sensitive };
      }
      if (subDecision.decision === 'require_approval' && !requiresApprovalReason) {
        requiresApprovalReason = `Batch step "${stepToolName}": ${subDecision.reason}`;
      }
      if (subDecision.sensitive) batchSensitive = true;
    }
    if (requiresApprovalReason && !userApproved) {
      return { decision: 'require_approval', reason: requiresApprovalReason, sensitive: batchSensitive };
    }
  }

  if (!hasAgentPermission(agent, tool.requiredPermission, settings)) {
    const scopeHint =
      settings.agentAuthScope === 'orchestrator_only'
        ? ' (global scope is restricted to Orchestrator Only)'
        : '';
    return {
      decision: 'deny',
      reason: `Agent "${agent?.name ?? 'unknown'}" lacks permission "${tool.requiredPermission}"${scopeHint}.`,
      sensitive: false,
    };
  }

  if (settings.mode === 'observe_only' && tool.mutating) {
    return {
      decision: 'deny',
      reason: `Operating mode is "observe_only"; mutating tool "${tool.name}" is blocked.`,
      sensitive: tool.sensitive,
    };
  }

  if (userApproved) {
    return { decision: 'allow', sensitive: tool.sensitive };
  }

  if (settings.mode === 'ask_before_action' && tool.mutating) {
    const sensitivity = isSensitiveInvocation(tool, args);
    return {
      decision: 'require_approval',
      reason: sensitivity.reason ?? `Operating mode is "ask_before_action"; approval required for "${tool.name}".`,
      sensitive: sensitivity.sensitive,
    };
  }

  if (settings.mode === 'full_autonomous') {
    const cons = isConsequentialAction(tool, args);
    if (cons.consequential && settings.sensitiveApprovalRequired) {
      return {
        decision: 'require_approval',
        reason: cons.reason ?? `Consequential action "${tool.name}" requires confirmation.`,
        sensitive: true,
      };
    }
    return { decision: 'allow', sensitive: cons.consequential };
  }

  return { decision: 'allow', sensitive: false };
}
