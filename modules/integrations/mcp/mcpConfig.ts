import { existsSync } from 'node:fs';
import path from 'node:path';
import { resolvePythonBin } from '../../../shared/utils/pythonBin.ts';
import os from 'node:os';

export interface McpServerConfig {
  id: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
  enabled: boolean;
  source: 'detected' | 'env' | 'configured';
}

function findLocalBin(exeName: string): string | null {
  const candidates = [
    path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? `${exeName}.exe` : exeName),
    path.join(os.homedir(), '.local', 'bin', exeName),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

export function resolveNotebookLmMcpConfig(): McpServerConfig {
  const envCmd = process.env.NEXUS_NOTEBOOKLM_MCP_CMD?.trim();
  if (envCmd) {
    return {
      id: 'notebooklm',
      command: envCmd,
      args: (process.env.NEXUS_NOTEBOOKLM_MCP_ARGS ?? '').split(' ').filter(Boolean),
      enabled: true,
      source: 'env',
    };
  }
  const detected = findLocalBin('notebooklm-mcp');
  return {
    id: 'notebooklm',
    command: detected ?? 'notebooklm-mcp',
    args: [],
    enabled: Boolean(detected),
    source: detected ? 'detected' : 'configured',
  };
}

export function resolveGoogleFlowMcpConfig(): McpServerConfig {
  const envCmd = process.env.NEXUS_GOOGLE_FLOW_MCP_CMD?.trim();
  if (envCmd) {
    return {
      id: 'google-flow',
      command: envCmd,
      args: (process.env.NEXUS_GOOGLE_FLOW_MCP_ARGS ?? '').split(' ').filter(Boolean),
      enabled: true,
      source: 'env',
    };
  }
  const scriptPath = path.resolve(process.cwd(), 'google-flow-kit', 'tools', 'mcp_server.py');
  const scriptExists = existsSync(scriptPath);
  return {
    id: 'google-flow',
    command: resolvePythonBin(),
    args: scriptExists ? [scriptPath] : [],
    enabled: scriptExists,
    source: scriptExists ? 'detected' : 'configured',
  };
}

export function resolveComfyUiUrl(): string {
  return (process.env.NEXUS_COMFYUI_URL?.trim() || 'http://127.0.0.1:8188').replace(/\/+$/, '');
}

export function resolveNotebookLmOfficialEndpoint(): string | null {
  const raw = process.env.NEXUS_NOTEBOOKLM_OFFICIAL_MCP_URL?.trim();
  return raw || null;
}
