import { randomUUID } from 'node:crypto';
import type {
  AgentRecord,
  AgentRole,
  MessageStatus,
  ModelRefRecord,
  RouterMode,
  StoredAttachmentMeta,
  StoredChatMessage,
} from '../repositories/interfaces.ts';
import type { ProviderId } from '../../contracts/types.ts';
import { queryWithRetry } from './pgPool.ts';

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToAgent(r: Record<string, unknown>): AgentRecord {
  const primaryProvider = r.primary_provider ? String(r.primary_provider) : null;
  const primaryModelId = r.primary_model_id ? String(r.primary_model_id) : null;
  const primary: ModelRefRecord | null =
    primaryProvider && primaryModelId
      ? { provider: primaryProvider as ProviderId, modelId: primaryModelId }
      : null;

  return {
    id: String(r.id),
    name: String(r.name),
    description: String(r.description ?? ''),
    category: String(r.category ?? 'General'),
    icon: String(r.icon ?? 'cloud'),
    color: String(r.color ?? 'cloud-white'),
    avatarColor: r.avatar_color ? String(r.avatar_color) : undefined,
    customColor: r.custom_color ? String(r.custom_color) : undefined,
    instructions: String(r.instructions ?? ''),
    role: (r.role ? String(r.role) : 'specialist') as AgentRole,
    isSystem: Boolean(Number(r.is_system ?? 0)),
    proactive: Boolean(Number(r.proactive ?? 1)),
    capabilities: safeJson<string[]>(r.capabilities_json, []),
    tools: safeJson<string[]>(r.tools_json, []),
    permissions: safeJson<Record<string, boolean>>(r.permissions_json, {}),
    status: (String(r.status ?? 'Ready') as AgentRecord['status']),
    pinned: Boolean(Number(r.pinned ?? 0)),
    aiConfig: {
      mode: (String(r.router_mode ?? 'manual') as RouterMode),
      primary,
      fallbacks: safeJson<ModelRefRecord[]>(r.fallbacks_json, []),
      freePoolIds: safeJson<string[]>(r.free_pool_ids_json, []),
      useOpenRouterFreeAuto: Boolean(Number(r.use_openrouter_free_auto ?? 0)),
      params: {
        temperature: Number(r.temperature ?? 0.7),
        maxTokens: Number(r.max_tokens ?? 2048),
      },
      effort: r.effort ? String(r.effort) : null,
    },
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function rowToMessage(r: Record<string, unknown>): StoredChatMessage {
  return {
    id: String(r.id),
    agentId: String(r.agent_id),
    chatKey: r.chat_key ? String(r.chat_key) : undefined,
    seq: Number(r.seq),
    role: String(r.role) as 'user' | 'assistant',
    content: String(r.content ?? ''),
    provider: r.provider ? (String(r.provider) as ProviderId) : undefined,
    modelId: r.model_id ? String(r.model_id) : undefined,
    fallbackNotice: r.fallback_notice ? String(r.fallback_notice) : undefined,
    attachments: safeJson<StoredAttachmentMeta[] | undefined>(r.attachments_json, undefined),
    error: Boolean(Number(r.error ?? 0)),
    status: String(r.status ?? 'completed') as MessageStatus,
    createdAt: String(r.created_at),
  };
}

const AGENT_SELECT = `
  SELECT a.*, c.instructions, c.router_mode, c.primary_provider, c.primary_model_id,
         c.fallbacks_json, c.free_pool_ids_json, c.use_openrouter_free_auto,
         c.temperature, c.max_tokens, c.effort
  FROM agents a
  LEFT JOIN agent_configs c ON c.agent_id = a.id
`;

export class PgAgentRepository {
  async list(): Promise<AgentRecord[]> {
    const res = await queryWithRetry(`${AGENT_SELECT} ORDER BY a.pinned DESC, a.updated_at DESC`);
    return res.rows.map(rowToAgent);
  }

  async getById(id: string): Promise<AgentRecord | null> {
    const res = await queryWithRetry(`${AGENT_SELECT} WHERE a.id = $1 LIMIT 1`, [id]);
    return res.rows[0] ? rowToAgent(res.rows[0]) : null;
  }

  async create(input: Partial<AgentRecord>): Promise<AgentRecord> {
    const id = input.id?.trim() || `bot-${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const cfg = input.aiConfig;
    await queryWithRetry(
      `INSERT INTO agents (
        id, name, description, category, icon, color, avatar_color, custom_color,
        status, pinned, role, proactive, is_system, capabilities_json, tools_json,
        permissions_json, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [
        id, input.name?.trim() || 'New Agent', input.description ?? '', input.category ?? 'General',
        input.icon ?? 'cloud', input.color ?? 'cloud-white', input.avatarColor ?? null, input.customColor ?? null,
        input.status ?? 'Ready', input.pinned ? 1 : 0, input.role ?? 'specialist',
        input.proactive === false ? 0 : 1, input.isSystem ? 1 : 0,
        JSON.stringify(input.capabilities ?? []), JSON.stringify(input.tools ?? []),
        JSON.stringify(input.permissions ?? {}), now, now,
      ],
    );
    await queryWithRetry(
      `INSERT INTO agent_configs (
        agent_id, instructions, router_mode, primary_provider, primary_model_id,
        fallbacks_json, free_pool_ids_json, use_openrouter_free_auto, temperature, max_tokens, effort
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        id, input.instructions ?? '', cfg?.mode ?? 'auto_fallback',
        cfg?.primary?.provider ?? null, cfg?.primary?.modelId ?? null,
        JSON.stringify(cfg?.fallbacks ?? []), JSON.stringify(cfg?.freePoolIds ?? []),
        cfg?.useOpenRouterFreeAuto ? 1 : 0, cfg?.params?.temperature ?? 0.7,
        cfg?.params?.maxTokens ?? 2048, cfg?.effort ?? null,
      ],
    );
    return (await this.getById(id))!;
  }

  async update(id: string, patch: Partial<AgentRecord>): Promise<AgentRecord | null> {
    const existing = await this.getById(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const cfg = patch.aiConfig ?? existing.aiConfig;
    await queryWithRetry(
      `UPDATE agents SET
        name=$1, description=$2, category=$3, icon=$4, color=$5,
        avatar_color=$6, custom_color=$7, status=$8, pinned=$9,
        proactive=$10, updated_at=$11
       WHERE id=$12`,
      [
        patch.name ?? existing.name, patch.description ?? existing.description,
        patch.category ?? existing.category, patch.icon ?? existing.icon,
        patch.color ?? existing.color, patch.avatarColor ?? existing.avatarColor ?? null,
        patch.customColor ?? existing.customColor ?? null, patch.status ?? existing.status,
        (patch.pinned ?? existing.pinned) ? 1 : 0, (patch.proactive ?? existing.proactive ?? true) ? 1 : 0,
        now, id,
      ],
    );
    await queryWithRetry(
      `UPDATE agent_configs SET
        instructions=$1, router_mode=$2, primary_provider=$3, primary_model_id=$4,
        fallbacks_json=$5, free_pool_ids_json=$6, use_openrouter_free_auto=$7,
        temperature=$8, max_tokens=$9, effort=$10
       WHERE agent_id=$11`,
      [
        patch.instructions ?? existing.instructions, cfg.mode,
        cfg.primary?.provider ?? null, cfg.primary?.modelId ?? null,
        JSON.stringify(cfg.fallbacks), JSON.stringify(cfg.freePoolIds),
        cfg.useOpenRouterFreeAuto ? 1 : 0, cfg.params.temperature,
        cfg.params.maxTokens, cfg.effort ?? null, id,
      ],
    );
    return this.getById(id);
  }

  async delete(id: string): Promise<boolean> {
    const res = await queryWithRetry('DELETE FROM agents WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }
}

export class PgMessageRepository {
  async listByAgent(agentId: string, limit?: number, chatKey?: string): Promise<StoredChatMessage[]> {
    const params: unknown[] = [agentId];
    const whereKey = chatKey !== undefined ? ` AND chat_key = $${params.push(chatKey)}` : '';
    const limitSql = limit && limit > 0 ? ` LIMIT $${params.push(Math.min(500, Math.floor(limit)))}` : '';
    const res = await queryWithRetry(
      `SELECT * FROM chat_messages WHERE agent_id = $1${whereKey} ORDER BY seq ASC${limitSql}`,
      params,
    );
    return res.rows.map(rowToMessage);
  }

  async listThreadsByAgent(agentId: string): Promise<Array<{ chatKey: string; messageCount: number; lastMessageAt: string }>> {
    const res = await queryWithRetry<{ chat_key: string; cnt: string; last_at: string }>(
      `SELECT chat_key, COUNT(*) AS cnt, MAX(created_at) AS last_at
       FROM chat_messages WHERE agent_id = $1 GROUP BY chat_key ORDER BY last_at DESC`,
      [agentId],
    );
    return res.rows.map((r) => ({
      chatKey: r.chat_key,
      messageCount: Number(r.cnt),
      lastMessageAt: r.last_at,
    }));
  }

  async append(input: {
    id?: string; agentId: string; chatKey?: string; role: 'user' | 'assistant';
    content: string; provider?: ProviderId; modelId?: string; fallbackNotice?: string;
    attachments?: StoredAttachmentMeta[]; error?: boolean; status?: MessageStatus;
  }): Promise<StoredChatMessage> {
    const seqRes = await queryWithRetry<{ next_seq: string }>(
      'SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM chat_messages WHERE agent_id = $1',
      [input.agentId],
    );
    const seq = Number(seqRes.rows[0]?.next_seq ?? 1);
    const id = input.id?.trim() || `msg-${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const res = await queryWithRetry(
      `INSERT INTO chat_messages (
        id, agent_id, chat_key, seq, role, content, provider, model_id,
        fallback_notice, attachments_json, error, status, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [
        id, input.agentId, input.chatKey ?? '', seq, input.role, input.content,
        input.provider ?? null, input.modelId ?? null, input.fallbackNotice ?? null,
        input.attachments ? JSON.stringify(input.attachments) : null,
        input.error ? 1 : 0, input.status ?? 'completed', now,
      ],
    );
    return rowToMessage(res.rows[0]);
  }

  async updateContentById(agentId: string, messageId: string, content: string): Promise<StoredChatMessage | null> {
    const res = await queryWithRetry(
      'UPDATE chat_messages SET content = $1 WHERE agent_id = $2 AND id = $3 RETURNING *',
      [content, agentId, messageId],
    );
    return res.rows[0] ? rowToMessage(res.rows[0]) : null;
  }

  async deleteById(agentId: string, messageId: string): Promise<boolean> {
    const res = await queryWithRetry('DELETE FROM chat_messages WHERE agent_id = $1 AND id = $2', [agentId, messageId]);
    return (res.rowCount ?? 0) > 0;
  }

  async clearByAgent(agentId: string, chatKey?: string): Promise<number> {
    const res = chatKey !== undefined
      ? await queryWithRetry('DELETE FROM chat_messages WHERE agent_id = $1 AND chat_key = $2', [agentId, chatKey])
      : await queryWithRetry('DELETE FROM chat_messages WHERE agent_id = $1', [agentId]);
    return res.rowCount ?? 0;
  }
}
