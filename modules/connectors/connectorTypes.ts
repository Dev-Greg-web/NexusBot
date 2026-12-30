export type ConnectorKind = 'mcp_stdio' | 'mcp_http' | 'rest_api';

export type ConnectorStatus = 'connected' | 'disconnected' | 'error' | 'disabled';

export interface ConnectorConfig {
  command?: string;
  args?: string[];
  envKeys?: string[];
  url?: string;
  baseUrl?: string;
  headerNames?: string[];
  allowLocalhost?: boolean;
  openApiSpec?: Record<string, unknown>;
}

export interface DiscoveredConnectorTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  method?: string;
  path?: string;
}

export interface ConnectorRecord {
  id: string;
  name: string;
  description: string;
  kind: ConnectorKind;
  enabled: boolean;
  config: ConnectorConfig;
  secretKeys: string[];
  requireApproval: boolean;
  allowedAgents: string[];
  tools: DiscoveredConnectorTool[];
  status: ConnectorStatus;
  lastError?: string;
  lastConnectedAt?: string;
  createdAt: string;
  updatedAt: string;
}
