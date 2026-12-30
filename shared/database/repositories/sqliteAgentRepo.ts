import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/connection.ts';
import {
  normalizeAiConfig,
  rowToAgent,
  VALID_PROVIDERS,
  VALID_STATUSES,
  type JoinedAgentRow,
} from './agentMappers.ts';
import type {
  AgentRecord,
  IAgentRepository,
  ImportLocalStoragePayload,
  ImportReport,
} from './interfaces.ts';

const SELECT_AGENT_JOIN = `
  SELECT a.*, c.instructions, c.router_mode, c.primary_provider, c.primary_model_id,
         c.fallbacks_json, c.free_pool_ids_json, c.use_openrouter_free_auto,
         c.temperature, c.max_tokens, c.effort
  FROM agents a
  LEFT JOIN agent_configs c ON c.agent_id = a.id
`;

export { normalizeAiConfig };

export class SqliteAgentRepository implements IAgentRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  list(): AgentRecord[] {
    const rows = this.db
      .prepare(`${SELECT_AGENT_JOIN} ORDER BY a.pinned DESC, a.updated_at DESC`)
      .all() as unknown as JoinedAgentRow[];
    return rows.map(rowToAgent);
  }

  getById(id: string): AgentRecord | null {
    const row = this.db
      .prepare(`${SELECT_AGENT_JOIN} WHERE a.id = ?`)
      .get(id) as unknown as JoinedAgentRow | undefined;
    return row ? rowToAgent(row) : null;
  }

  private insertAgentAndConfig(agent: AgentRecord): void {
    this.db
      .prepare(`
        INSERT INTO agents
          (id, name, description, category, icon, color, avatar_color, custom_color, status, pinned, role, is_system, proactive, capabilities_json, tools_json, permissions_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        agent.id, agent.name, agent.description, agent.category, agent.icon, agent.color,
        agent.avatarColor ?? null, agent.customColor ?? null, agent.status,
        agent.pinned ? 1 : 0,
        agent.role === 'system_orchestrator' ? 'system_orchestrator' : agent.role === 'system_hidden' ? 'system_hidden' : agent.role === 'orchestrator' ? 'orchestrator' : 'specialist',
        agent.isSystem || agent.id === 'nexus-orchestrator' ? 1 : 0,
        agent.proactive === false ? 0 : 1,
        JSON.stringify(agent.capabilities ?? []),
        JSON.stringify(agent.tools ?? []),
        JSON.stringify(agent.permissions ?? {}),
        agent.createdAt, agent.updatedAt,
      );
    this.db
      .prepare(`
        INSERT INTO agent_configs
          (agent_id, instructions, router_mode, primary_provider, primary_model_id,
           fallbacks_json, free_pool_ids_json, use_openrouter_free_auto, temperature, max_tokens, effort)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        agent.id, agent.instructions, agent.aiConfig.mode,
        agent.aiConfig.primary?.provider ?? null, agent.aiConfig.primary?.modelId ?? null,
        JSON.stringify(agent.aiConfig.fallbacks), JSON.stringify(agent.aiConfig.freePoolIds),
        agent.aiConfig.useOpenRouterFreeAuto ? 1 : 0,
        agent.aiConfig.params.temperature, agent.aiConfig.params.maxTokens, agent.aiConfig.effort ?? null,
      );
  }

  create(input: Partial<AgentRecord>): AgentRecord {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) throw new Error('Agent name is required.');
    const now = new Date().toISOString();
    const record: AgentRecord = {
      id: typeof input.id === 'string' && input.id.trim() ? input.id.trim() : `bot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      description: typeof input.description === 'string' ? input.description : '',
      category: typeof input.category === 'string' && input.category ? input.category : 'General',
      icon: typeof input.icon === 'string' && input.icon ? input.icon : 'cloud',
      color: typeof input.color === 'string' && input.color ? input.color : 'cloud-white',
      avatarColor: typeof input.avatarColor === 'string' ? input.avatarColor : undefined,
      customColor: typeof input.customColor === 'string' ? input.customColor : undefined,
      instructions: typeof input.instructions === 'string' ? input.instructions : '',
      aiConfig: normalizeAiConfig(input.aiConfig),
      status: input.status && VALID_STATUSES.has(input.status) ? input.status : 'Ready',
      pinned: Boolean(input.pinned),
      role:
        input.role === 'system_orchestrator' || input.id === 'nexus-orchestrator'
          ? 'system_orchestrator'
          : input.role === 'system_hidden'
            ? 'system_hidden'
            : input.role === 'orchestrator' || name.toLowerCase().includes('nexus core')
              ? 'orchestrator'
              : 'specialist',
      isSystem: Boolean(input.isSystem) || input.id === 'nexus-orchestrator',
      proactive: input.proactive !== false,
      capabilities: Array.isArray(input.capabilities) ? input.capabilities : [],
      tools: Array.isArray(input.tools) ? input.tools : [],
      permissions: input.permissions && typeof input.permissions === 'object' ? input.permissions : {},
      createdAt: typeof input.createdAt === 'string' && input.createdAt ? input.createdAt : now,
      updatedAt: typeof input.updatedAt === 'string' && input.updatedAt ? input.updatedAt : now,
    };
    withTransaction(this.db, () => this.insertAgentAndConfig(record));
    return record;
  }

  update(id: string, patch: Partial<AgentRecord>): AgentRecord | null {
    return withTransaction(this.db, () => {
      const existing = this.getById(id);
      if (!existing) return null;
      const protectSystem = Boolean(existing.isSystem) || existing.id === 'nexus-orchestrator';
      const next: AgentRecord = {
        ...existing,
        name: typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim() : existing.name,
        description: typeof patch.description === 'string' ? patch.description : existing.description,
        category: typeof patch.category === 'string' && patch.category ? patch.category : existing.category,
        icon: typeof patch.icon === 'string' && patch.icon ? patch.icon : existing.icon,
        color: typeof patch.color === 'string' && patch.color ? patch.color : existing.color,
        avatarColor: patch.avatarColor !== undefined ? patch.avatarColor : existing.avatarColor,
        customColor: patch.customColor !== undefined ? patch.customColor : existing.customColor,
        instructions:
          protectSystem && (!patch.instructions || !patch.instructions.includes('NEXUS ORCHESTRATOR'))
            ? existing.instructions
            : typeof patch.instructions === 'string' ? patch.instructions : existing.instructions,
        aiConfig: patch.aiConfig ? normalizeAiConfig({ ...existing.aiConfig, ...patch.aiConfig }) : existing.aiConfig,
        status: patch.status && VALID_STATUSES.has(patch.status) ? patch.status : existing.status,
        pinned: protectSystem ? true : typeof patch.pinned === 'boolean' ? patch.pinned : existing.pinned,
        role: protectSystem
          ? (existing.role === 'system_hidden' ? 'system_hidden' : 'system_orchestrator')
          : patch.role === 'orchestrator' || patch.role === 'specialist' || patch.role === 'system_hidden' ? patch.role : existing.role,
        isSystem: protectSystem ? true : existing.isSystem,
        proactive: typeof patch.proactive === 'boolean' ? patch.proactive : existing.proactive,
        capabilities: Array.isArray(patch.capabilities) ? patch.capabilities : existing.capabilities,
        tools: Array.isArray(patch.tools) ? patch.tools : existing.tools,
        permissions: patch.permissions && typeof patch.permissions === 'object' ? patch.permissions : existing.permissions,
        updatedAt: new Date().toISOString(),
      };
      this.db
        .prepare(`
          UPDATE agents SET name=?, description=?, category=?, icon=?, color=?,
            avatar_color=?, custom_color=?, status=?, pinned=?, role=?, is_system=?, proactive=?,
            capabilities_json=?, tools_json=?, permissions_json=?, updated_at=?
          WHERE id=?
        `)
        .run(
          next.name, next.description, next.category, next.icon, next.color,
          next.avatarColor ?? null, next.customColor ?? null, next.status,
          next.pinned ? 1 : 0,
          next.role === 'system_orchestrator' ? 'system_orchestrator' : next.role === 'system_hidden' ? 'system_hidden' : next.role === 'orchestrator' ? 'orchestrator' : 'specialist',
          next.isSystem ? 1 : 0,
          next.proactive === false ? 0 : 1,
          JSON.stringify(next.capabilities ?? []),
          JSON.stringify(next.tools ?? []),
          JSON.stringify(next.permissions ?? {}),
          next.updatedAt, id,
        );
      this.db
        .prepare(`
          UPDATE agent_configs SET instructions=?, router_mode=?, primary_provider=?, primary_model_id=?,
            fallbacks_json=?, free_pool_ids_json=?, use_openrouter_free_auto=?, temperature=?, max_tokens=?, effort=?
          WHERE agent_id=?
        `)
        .run(next.instructions, next.aiConfig.mode, next.aiConfig.primary?.provider ?? null, next.aiConfig.primary?.modelId ?? null, JSON.stringify(next.aiConfig.fallbacks), JSON.stringify(next.aiConfig.freePoolIds), next.aiConfig.useOpenRouterFreeAuto ? 1 : 0, next.aiConfig.params.temperature, next.aiConfig.params.maxTokens, next.aiConfig.effort ?? null, id);
      return next;
    });
  }

  delete(id: string): boolean {
    const existing = this.getById(id);
    if (!existing) return false;
    if (existing.isSystem || id === 'nexus-orchestrator' || existing.role === 'system_orchestrator') {
      return false;
    }
    const res = this.db.prepare('DELETE FROM agents WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  importBatch(payload: ImportLocalStoragePayload): ImportReport {
    const report: ImportReport = { importedAgents: 0, skippedAgents: 0, importedMessages: 0, skippedMessages: 0, errors: [] };
    withTransaction(this.db, () => {
      for (let i = 0; i < payload.bots.length; i++) {
        const raw = payload.bots[i] as Partial<AgentRecord> | null;
        if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) {
          report.errors.push(`Bot at index ${i} skipped: missing valid string id.`);
          report.skippedAgents++;
          continue;
        }
        if (this.db.prepare('SELECT 1 FROM agents WHERE id = ?').get(raw.id)) { report.skippedAgents++; continue; }
        const now = new Date().toISOString();
        this.insertAgentAndConfig({
          id: raw.id.trim(),
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Untitled Bot',
          description: typeof raw.description === 'string' ? raw.description : '',
          category: typeof raw.category === 'string' && raw.category ? raw.category : 'General',
          icon: typeof raw.icon === 'string' && raw.icon ? raw.icon : 'cloud',
          color: typeof raw.color === 'string' && raw.color ? raw.color : 'cloud-white',
          avatarColor: typeof raw.avatarColor === 'string' ? raw.avatarColor : undefined,
          customColor: typeof raw.customColor === 'string' ? raw.customColor : undefined,
          instructions: typeof raw.instructions === 'string' ? raw.instructions : '',
          aiConfig: normalizeAiConfig(raw.aiConfig),
          status: raw.status && VALID_STATUSES.has(raw.status) ? raw.status : 'Ready',
          pinned: Boolean(raw.pinned),
          createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : now,
          updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : now,
        });
        report.importedAgents++;
      }
      if (payload.messagesByBot && typeof payload.messagesByBot === 'object') {
        for (const [agentId, list] of Object.entries(payload.messagesByBot)) {
          if (!Array.isArray(list)) continue;
          if (!this.db.prepare('SELECT 1 FROM agents WHERE id = ?').get(agentId)) {
            report.errors.push(`Messages for unknown agent "${agentId}" skipped.`);
            report.skippedMessages += list.length;
            continue;
          }
          let nextSeq = Number((this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM chat_messages WHERE agent_id = ?').get(agentId) as { m: number }).m);
          for (const rawMsg of list) {
            const m = rawMsg as Record<string, unknown> | null;
            if (!m || typeof m.id !== 'string' || !m.id.trim() || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') {
              report.skippedMessages++;
              continue;
            }
            if (this.db.prepare('SELECT 1 FROM chat_messages WHERE id = ?').get(m.id)) { report.skippedMessages++; continue; }
            nextSeq++;
            this.db.prepare(`INSERT INTO chat_messages (id, agent_id, seq, role, content, provider, model_id, fallback_notice, error, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
              m.id, agentId, nextSeq, m.role, m.content,
              typeof m.provider === 'string' && VALID_PROVIDERS.has(m.provider) ? m.provider : null,
              typeof m.modelId === 'string' ? m.modelId : null,
              typeof m.fallbackNotice === 'string' ? m.fallbackNotice : null,
              m.error ? 1 : 0, m.error ? 'error' : 'completed',
              typeof m.createdAt === 'string' ? m.createdAt : new Date().toISOString(),
            );
            report.importedMessages++;
          }
        }
      }
    });
    return report;
  }
}


