import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type {
  ConnectorConfig,
  ConnectorKind,
  ConnectorRecord,
  ConnectorStatus,
  DiscoveredConnectorTool,
} from './connectorTypes.ts';

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class ConnectorRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  private rowToRecord(r: Record<string, unknown>): ConnectorRecord {
    return {
      id: String(r.id),
      name: String(r.name),
      description: String(r.description ?? ''),
      kind: r.kind as ConnectorKind,
      enabled: Boolean(r.enabled),
      config: parseJson<ConnectorConfig>(r.config_json as string, {}),
      secretKeys: parseJson<string[]>(r.secret_keys_json as string, []),
      requireApproval: Boolean(r.require_approval),
      allowedAgents: parseJson<string[]>(r.allowed_agents_json as string, []),
      tools: parseJson<DiscoveredConnectorTool[]>(r.tools_json as string, []),
      status: (r.status as ConnectorStatus) ?? 'disconnected',
      lastError: r.last_error ? String(r.last_error) : undefined,
      lastConnectedAt: r.last_connected_at ? String(r.last_connected_at) : undefined,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  list(): ConnectorRecord[] {
    const rows = this.db.prepare('SELECT * FROM connectors ORDER BY created_at DESC').all() as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToRecord(r));
  }

  getById(id: string): ConnectorRecord | null {
    const row = this.db.prepare('SELECT * FROM connectors WHERE id = ?').get(id) as unknown as Record<string, unknown> | undefined;
    return row ? this.rowToRecord(row) : null;
  }

  create(input: {
    id?: string;
    name: string;
    description?: string;
    kind: ConnectorKind;
    enabled?: boolean;
    config?: ConnectorConfig;
    secretKeys?: string[];
    requireApproval?: boolean;
    allowedAgents?: string[];
  }): ConnectorRecord {
    const id = input.id?.trim() || `conn-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const forceApproval = id.includes('google-flow') || input.name.toLowerCase().includes('google-flow');
    this.db.prepare(`
      INSERT INTO connectors (
        id, name, description, kind, enabled, config_json, secret_keys_json,
        require_approval, allowed_agents_json, tools_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?)
    `).run(
      id,
      input.name.trim(),
      input.description ?? '',
      input.kind,
      input.enabled === false ? 0 : 1,
      JSON.stringify(input.config ?? {}),
      JSON.stringify(input.secretKeys ?? []),
      forceApproval ? 1 : input.requireApproval === false ? 0 : 1,
      JSON.stringify(input.allowedAgents ?? []),
      input.enabled === false ? 'disabled' : 'disconnected',
      now,
      now,
    );
    return this.getById(id)!;
  }

  update(id: string, patch: Partial<{
    name: string;
    description: string;
    enabled: boolean;
    config: ConnectorConfig;
    secretKeys: string[];
    requireApproval: boolean;
    allowedAgents: string[];
    tools: DiscoveredConnectorTool[];
    status: ConnectorStatus;
    lastError: string | null;
    lastConnectedAt: string | null;
  }>): ConnectorRecord | null {
    const existing = this.getById(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE connectors SET
        name = ?, description = ?, enabled = ?, config_json = ?, secret_keys_json = ?,
        require_approval = ?, allowed_agents_json = ?, tools_json = ?,
        status = ?, last_error = ?, last_connected_at = ?, updated_at = ?
      WHERE id = ?
    `).run(
      patch.name?.trim() ?? existing.name,
      patch.description ?? existing.description,
      (patch.enabled ?? existing.enabled) ? 1 : 0,
      JSON.stringify(patch.config ?? existing.config),
      JSON.stringify(patch.secretKeys ?? existing.secretKeys),
      (patch.requireApproval ?? existing.requireApproval) ? 1 : 0,
      JSON.stringify(patch.allowedAgents ?? existing.allowedAgents),
      JSON.stringify(patch.tools ?? existing.tools),
      patch.status ?? existing.status,
      patch.lastError !== undefined ? patch.lastError : (existing.lastError ?? null),
      patch.lastConnectedAt !== undefined ? patch.lastConnectedAt : (existing.lastConnectedAt ?? null),
      now,
      id,
    );
    return this.getById(id);
  }

  delete(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM connectors WHERE id = ?').run(id).changes) > 0;
  }
}
