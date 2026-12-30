import { computerUseService } from './computerUseService.ts';
import { parseComputerToolCallsDetailed, type ComputerToolParseResult } from './computerUseToolCalls.ts';
import type { NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { deskMcpManager } from './deskMcpManager.ts';
import { EmergencyStopError, killSwitch } from '../../shared/security/killSwitch.ts';

export type DeskMcpReadinessResult =
  | { ready: true; tools: NormalizedComputerTool[] }
  | {
      ready: false;
      code: 'EMERGENCY_STOP' | 'CANCELLED' | 'DESK_MCP_UNAVAILABLE' | 'DESK_MCP_INIT_FAILED' | 'DESK_MCP_NO_TOOLS';
      reason: string;
    };

export async function ensureDeskMcpReadyForGuiTask(opts?: {
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<DeskMcpReadinessResult> {
  if (killSwitch.isStopped()) {
    return { ready: false, code: 'EMERGENCY_STOP', reason: 'EMERGENCY_STOP: Emergency Stop is active.' };
  }
  if (opts?.signal?.aborted) {
    return { ready: false, code: 'CANCELLED', reason: 'CANCELLED: Task was cancelled before desk-mcp initialization.' };
  }
  if (!deskMcpManager.isInstalled()) {
    return {
      ready: false,
      code: 'DESK_MCP_UNAVAILABLE',
      reason: 'DESK_MCP_UNAVAILABLE: desk-mcp is not installed; required GUI tools are unavailable.',
    };
  }

  if (!deskMcpManager.isConnected()) {
    const combinedSignal = killSwitch.combineSignal(opts?.signal);
    let onAbort: (() => void) | undefined;
    try {
      const abortPromise = new Promise<never>((_, reject) => {
        onAbort = () => {
          reject(
            killSwitch.isStopped()
              ? new EmergencyStopError('Emergency Stop activated during desk-mcp initialization.')
              : new Error('CANCELLED: Task was cancelled during desk-mcp initialization.'),
          );
        };
        if (combinedSignal.aborted) {
          onAbort();
          return;
        }
        combinedSignal.addEventListener('abort', onAbort, { once: true });
      });
      await Promise.race([
        deskMcpManager.start(opts?.timeoutMs ?? 30_000),
        abortPromise,
      ]);
    } catch (err) {
      if (killSwitch.isStopped() || err instanceof EmergencyStopError) {
        return { ready: false, code: 'EMERGENCY_STOP', reason: 'EMERGENCY_STOP: Emergency Stop activated during desk-mcp initialization.' };
      }
      if (opts?.signal?.aborted) {
        return { ready: false, code: 'CANCELLED', reason: 'CANCELLED: Task was cancelled during desk-mcp initialization.' };
      }
      const msg = err instanceof Error ? err.message : String(err);
      return { ready: false, code: 'DESK_MCP_INIT_FAILED', reason: `DESK_MCP_INIT_FAILED: ${msg}` };
    } finally {
      if (onAbort) combinedSignal.removeEventListener('abort', onAbort);
    }

    if (killSwitch.isStopped()) {
      return { ready: false, code: 'EMERGENCY_STOP', reason: 'EMERGENCY_STOP: Emergency Stop activated during desk-mcp initialization.' };
    }
    if (opts?.signal?.aborted) {
      return { ready: false, code: 'CANCELLED', reason: 'CANCELLED: Task was cancelled during desk-mcp initialization.' };
    }
  }

  const tools = deskMcpManager.getDiscoveredTools();
  if (!deskMcpManager.isConnected() || tools.length === 0) {
    return {
      ready: false,
      code: 'DESK_MCP_NO_TOOLS',
      reason: 'DESK_MCP_NO_TOOLS: desk-mcp connected but exposed no GUI tools.',
    };
  }
  return { ready: true, tools };
}

export async function parseComputerToolCallsWithDiscovery(
  text: string,
  signal?: AbortSignal,
): Promise<{
  availableTools: NormalizedComputerTool[];
  knownTools: Set<string>;
  parsed: ComputerToolParseResult;
}> {
  let availableTools = computerUseService.listTools();
  let knownTools = new Set(availableTools.map((tool) => tool.name));
  let parsed = text.trim().length > 0
    ? parseComputerToolCallsDetailed(text, knownTools)
    : { calls: [], errors: [], hasToolSyntax: false };
  if (
    parsed.errors.some((err) => err.startsWith('Unknown Computer Use tool ')) &&
    deskMcpManager.isInstalled() &&
    !deskMcpManager.isConnected() &&
    !killSwitch.isStopped() &&
    !signal?.aborted
  ) {
    try {
      await deskMcpManager.start();
    } catch (err) {
      if (err instanceof EmergencyStopError || killSwitch.isStopped()) throw err;
    }
    availableTools = computerUseService.listTools();
    knownTools = new Set(availableTools.map((tool) => tool.name));
    parsed = parseComputerToolCallsDetailed(text, knownTools);
  }
  return { availableTools, knownTools, parsed };
}
