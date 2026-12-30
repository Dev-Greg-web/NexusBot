import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { wrapUntrustedScreenContent } from '../computer-use/screenContentGuard.ts';
import type { NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { ConnectorRepository } from './connectorRepo.ts';
import { McpConnectorClient } from './mcpConnectorClient.ts';
import { discoverOpenApiTools, runRestConnectorTool } from './restConnectorRunner.ts';
import type { ConnectorRecord, DiscoveredConnectorTool } from './connectorTypes.ts';

function isGoogleFlowConnector(c: ConnectorRecord, toolName?: string): boolean {
  return (
    c.id.includes('google-flow') ||
    c.name.toLowerCase().includes('google-flow') ||
    toolName === 'flow_generate_video'
  );
}

class ConnectorManager {
  private readonly clients = new Map<string, McpConnectorClient>();
  private killHookRegistered = false;

  private ensureKillHook(): void {
    if (this.killHookRegistered) return;
    this.killHookRegistered = true;
    killSwitch.registerKillHook(() => {
      void this.disconnectAll();
    });
  }

  async connectAndDiscover(db: DatabaseSync, connectorId: string): Promise<{ ok: true; tools: DiscoveredConnectorTool[] } | { ok: false; error: string }> {
    this.ensureKillHook();
    const repo = new ConnectorRepository(db);
    const connector = repo.getById(connectorId);
    if (!connector) return { ok: false, error: 'Connector not found.' };

    try {
      let tools: DiscoveredConnectorTool[] = [];
      if (connector.kind === 'rest_api') {
        tools = discoverOpenApiTools(connector.config.openApiSpec);
      } else {
        const client = new McpConnectorClient(connector);
        tools = await client.connect();
        this.clients.set(connector.id, client);
      }
      repo.update(connector.id, {
        tools,
        status: 'connected',
        lastError: null,
        lastConnectedAt: new Date().toISOString(),
      });
      return { ok: true, tools };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      repo.update(connector.id, { status: 'error', lastError: msg.slice(0, 300) });
      return { ok: false, error: msg };
    }
  }

  async disconnect(connectorId: string): Promise<void> {
    const client = this.clients.get(connectorId);
    if (client) {
      this.clients.delete(connectorId);
      await client.disconnect();
    }
  }

  async disconnectAll(): Promise<void> {
    const ids = [...this.clients.keys()];
    await Promise.all(ids.map((id) => this.disconnect(id)));
  }

  getActiveComputerTools(db: DatabaseSync): NormalizedComputerTool[] {
    const repo = new ConnectorRepository(db);
    const result: NormalizedComputerTool[] = [];
    for (const c of repo.list()) {
      if (!c.enabled) continue;
      const prefix = c.kind === 'rest_api' ? `api_${c.id}_` : `mcp_${c.id}_`;
      for (const t of c.tools) {
        const requiresApproval = c.requireApproval || isGoogleFlowConnector(c, t.name);
        result.push({
          name: `${prefix}${t.name}`,
          source: 'desk_mcp',
          title: `${c.name}: ${t.name}`,
          description: t.description ?? `Tool ${t.name} from connector ${c.name}`,
          inputSchema: t.inputSchema ?? { type: 'object', additionalProperties: true },
          requiredPermission: 'computer.files.read',
          mutating: requiresApproval,
          sensitive: requiresApproval,
        });
      }
    }
    return result;
  }

  async callConnectorTool(
    db: DatabaseSync,
    fullToolName: string,
    args: Record<string, unknown>,
    agentId?: string,
  ): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
    const repo = new ConnectorRepository(db);
    for (const c of repo.list()) {
      const prefix = c.kind === 'rest_api' ? `api_${c.id}_` : `mcp_${c.id}_`;
      if (!fullToolName.startsWith(prefix)) continue;
      if (!c.enabled) return { ok: false, error: `Connector "${c.name}" is disabled.` };
      if (c.allowedAgents.length > 0 && agentId && !c.allowedAgents.includes(agentId)) {
        return { ok: false, error: `Agent "${agentId}" is not allowed to use connector "${c.name}".` };
      }
      const rawToolName = fullToolName.slice(prefix.length);
      const toolDef = c.tools.find((t) => t.name === rawToolName);
      const safeArgs = { ...args };
      if (isGoogleFlowConnector(c, rawToolName) && !safeArgs.workdir) {
        const mediaRoot = process.env.NEXUS_MEDIA_DIR?.trim() || path.resolve(process.cwd(), 'data', 'media');
        safeArgs.workdir = path.join(mediaRoot, 'flow-workspace');
      }
      try {
        let output: unknown;
        if (c.kind === 'rest_api') {
          if (!toolDef) return { ok: false, error: `Unknown REST operation: ${rawToolName}` };
          output = await runRestConnectorTool(c, toolDef, safeArgs);
        } else {
          let client = this.clients.get(c.id);
          if (!client) {
            const connected = await this.connectAndDiscover(db, c.id);
            if (!connected.ok) return connected;
            client = this.clients.get(c.id);
          }
          if (!client) return { ok: false, error: `Connector "${c.name}" failed to initialize.` };
          output = await client.callTool(rawToolName, safeArgs);
        }
        return { ok: true, text: wrapUntrustedScreenContent(fullToolName, JSON.stringify(output, null, 2)) };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    return { ok: false, error: `No connector matched tool "${fullToolName}".` };
  }
}

export const connectorManager = new ConnectorManager();
