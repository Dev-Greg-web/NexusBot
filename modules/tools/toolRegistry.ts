import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { deskMcpManager } from '../computer-use/deskMcpManager.ts';
import { BUILTIN_TOOLS } from './toolRegistryBuiltins.ts';
export type UniversalToolId =
  | 'presentation'
  | 'document'
  | 'filesystem'
  | 'terminal'
  | 'computer_use'
  | 'notebooklm'
  | 'gemini'
  | 'video_editing'
  | 'davinci_resolve'
  | 'browser'
  | 'research'
  | 'memory'
  | 'files'
  | 'system_info'
  | 'code_runner'
  | 'code_symbols';

export interface ToolRegistryContext {
  agent?: AgentRecord | null;
  hasAttachments?: boolean;
}

export interface ToolAvailabilityInfo {
  available: boolean;
  permitted: boolean;
  reason?: string;
}

export interface RegisteredTool {
  id: UniversalToolId;
  name: string;
  description: string;
  capabilities: string[];
  supportedTaskTypes: string[];
  requiredParams: string[];
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  requiredPermissions: string[];
  limitations: string[];
  verificationMethod: string;
  /** Lower priority number = preferred when multiple tools can fulfill a task. */
  priority: number;
  /** True if the tool is independent from desk-mcp / GUI automation. */
  native: boolean;
  /** Callable tool names exposed in the `<computer_tool ... />` loop if applicable. */
  actionTools?: string[];
  checkAvailability: (ctx: ToolRegistryContext) => ToolAvailabilityInfo;
}


const builtinTools = new Map<string, RegisteredTool>();
const dynamicTools = new Map<string, RegisteredTool>();

for (const tool of BUILTIN_TOOLS) {
  builtinTools.set(tool.id, tool);
}

/**
 * Register a new tool dynamically without permanently overwriting built-in tools.
 */
export function registerTool(tool: RegisteredTool): void {
  dynamicTools.set(tool.id, tool);
}

export function unregisterTool(id: string): boolean {
  return dynamicTools.delete(id);
}

export function getRegisteredTool(id: string): RegisteredTool | undefined {
  return dynamicTools.get(id) ?? builtinTools.get(id);
}

export function listRegisteredTools(ctx: ToolRegistryContext = {}): Array<RegisteredTool & ToolAvailabilityInfo> {
  const merged = new Map<string, RegisteredTool>([...builtinTools, ...dynamicTools]);
  return [...merged.values()]
    .map((tool) => {
      // Keep desk-mcp action tools fresh from dynamic discovery
      const actionTools =
        tool.id === 'computer_use' ? deskMcpManager.getDiscoveredTools().map((t) => t.name) : tool.actionTools;
      const status = tool.checkAvailability(ctx);
      return { ...tool, actionTools, ...status };
    })
    .sort((a, b) => a.priority - b.priority);
}
