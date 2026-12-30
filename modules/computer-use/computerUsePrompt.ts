import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { hasAgentPermission } from './computerUsePermissions.ts';
import { computerUseService } from './computerUseService.ts';
import { ALL_COMPUTER_USE_PERMISSIONS } from '../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { formatSchemaHint } from './toolSchemaValidator.ts';

export const COMPUTER_USE_TAG_SYNTAX = [
  'Emit tool calls only as `<computer_tool name="EXACT_REGISTERED_NAME">JSON_OBJECT</computer_tool>`.',
  'Example: `<computer_tool name="fs_read_file">{"path":"C:/work/notes.txt"}</computer_tool>`. ',
  'Use the exact registered name and the exact schema fields shown below. The JSON object is the tag body; do not put JSON in an args attribute.',
  'This avoids quote ambiguity. Do not add any other attributes, prose inside a tag, or Markdown fences around a tool call.',
].join('\n');

export function agentHasAnyComputerPermission(agent: AgentRecord | null | undefined): boolean {
  if (!agent) return false;
  const settings = computerUseService.getSettings();
  return ALL_COMPUTER_USE_PERMISSIONS.some((permission) => hasAgentPermission(agent, permission, settings));
}

function formatToolSignature(inputSchema: Record<string, unknown> | undefined): string {
  const hint = formatSchemaHint(inputSchema, 6);
  return hint ? ` args${hint}` : '';
}

export function buildComputerUsePromptBlock(agent: AgentRecord, opts?: { guiOnly?: boolean }): string | null {
  if (!agentHasAnyComputerPermission(agent)) return null;
  if (killSwitch.isStopped()) {
    const state = killSwitch.getState();
    return ['## WINDOWS COMPUTER USE — EMERGENCY STOP ACTIVE', `Global Computer Use lock is ENGAGED (${state.reason ?? 'stopped by user'}).`, 'ALL desktop, mouse, keyboard, window, filesystem, and terminal tools are BLOCKED by the backend.', 'Do NOT emit <computer_tool /> tags and do NOT attempt to bypass or release Emergency Stop.'].join('\n');
  }
  const status = computerUseService.getStatus();
  const settings = status.settings;
  const granted = ALL_COMPUTER_USE_PERMISSIONS.filter((permission) => hasAgentPermission(agent, permission, settings));
  const tools = computerUseService.listTools().filter((tool) => hasAgentPermission(agent, tool.requiredPermission, settings));
  const guiOnly = Boolean(opts?.guiOnly);
  const deskList = tools.filter((tool) => tool.source === 'desk_mcp').map((tool) => `- \`${tool.name}\` (${tool.requiredPermission}${tool.sensitive ? ', sensitive' : ''})${formatToolSignature(tool.inputSchema)}: ${tool.description.slice(0, 100)}`).join('\n');
  const fsList = guiOnly ? '' : tools.filter((tool) => tool.source === 'local_fs' && !tool.name.startsWith('presentation_')).map((tool) => (
    tool.name.startsWith('browser_') || tool.name === 'doc_create' || tool.name === 'learning_create_quiz' || tool.name === 'learning_create_deck'
      ? `- \`${tool.name}\` (${tool.requiredPermission}${tool.sensitive ? ', sensitive' : ''}) Input schema: ${JSON.stringify(tool.inputSchema)}: ${tool.description.slice(0, 160)}`
      : `- \`${tool.name}\` (${tool.requiredPermission}${tool.sensitive ? ', sensitive' : ''})${formatToolSignature(tool.inputSchema)}: ${tool.description.slice(0, 100)}`
  )).join('\n');
  const presList = guiOnly ? '' : tools.filter((tool) => tool.name.startsWith('presentation_')).map((tool) => `- \`${tool.name}\` (${tool.requiredPermission}) Input schema: ${JSON.stringify(tool.inputSchema)}\n  Contract: ${tool.description}`).join('\n');
  const shellList = guiOnly ? '' : tools.filter((tool) => tool.source === 'local_shell').map((tool) => `- \`${tool.name}\` (${tool.requiredPermission})${formatToolSignature(tool.inputSchema)}: ${tool.description.slice(0, 120)}`).join('\n');
  const approvedDirs = settings.allowAllUserDirs ? 'ALL user-accessible non-system directories (protected OS & secret paths remain blocked)' : settings.approvedDirs.join(', ') || '(none)';
  const guiOnlyNotice = guiOnly ? '### STRICT GUI-ONLY MODE: Only desk-mcp `computer_*` tools are allowed. Do NOT call `fs_*`, `doc_*`, `shell_*`, `code_*`, or `presentation_*`. Use `computer_key` only with a main key (never standalone `"win"`; use `computer_launch` to open apps). For multi-line/long text use `inputMode: "paste"` in `computer_type`.' : '';
  const modeDirective = settings.mode === 'full_autonomous'
    ? ['### FULL AUTONOMOUS EXECUTION ACTIVE', 'You are explicitly authorized to execute multi-step desktop, file, browser, and terminal workflows independently without asking for confirmation between routine steps.', '- Do NOT stop after describing a plan — actually execute the requested work until completed and verified.', '- Recover from ordinary errors where safe.', '- Never bypass Windows UAC, disable antivirus/firewall, extract credentials, or hide activity from the user.'].join('\n')
    : settings.mode === 'observe_only' ? '### OBSERVE ONLY MODE: Only observation/read tools are permitted. Do not attempt mutating actions.' : '### ASK BEFORE ACTION MODE: Mutating actions will prompt the user for approval.';
  const deskFallback = status.installed
    ? '\n### desk-mcp Tools\n(desk-mcp is installed but not connected yet; desktop GUI tools are discovered on demand when desk-mcp starts. Use only exact registered tool names.)'
    : '\n### desk-mcp Tools\n(desk-mcp is not installed; desktop GUI tools are unavailable.)';
  return ['## WINDOWS COMPUTER USE (desk-mcp + Local Filesystem + Shell)', `Mode: \`${settings.mode}\` | Auth Scope: \`${settings.agentAuthScope}\` | desk-mcp connected: \`${status.connected}\` | Emergency Stop: \`${status.emergencyStopped}\``, `Your granted permissions: ${granted.join(', ')}`, `Authorized directories: ${approvedDirs}`, guiOnlyNotice, modeDirective, COMPUTER_USE_TAG_SYNTAX, 'Keep tool-call JSON compact: no duplicated descriptions between `plan` and `slides`.', 'Malformed tags are rejected; never write a tool tag as user-facing prose.', deskList ? `\n### desk-mcp Tools\n${deskList}` : deskFallback, presList ? `\n### Presentation Design Engine Tools\nFor current products/features/prices, run web search FIRST and pass verified facts into \`presentation_create\`. Never invent definitions or fake stats (e.g. +45%, 99.2%); proofread Polish spelling.\n${presList}` : '', fsList ? `\n### Direct Local Filesystem Tools\n${fsList}` : '', shellList ? `\n### Local Terminal Tool\n${shellList}` : ''].filter(Boolean).join('\n');
}
