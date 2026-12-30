import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/connection.ts';
import type { ProviderId } from '../../contracts/types.ts';
import type {
  IMessageRepository,
  MessageStatus,
  StoredAttachmentMeta,
  StoredChatMessage,
} from './interfaces.ts';

interface MessageRow {
  id: string;
  agent_id: string;
  chat_key?: string;
  seq: number;
  role: 'user' | 'assistant';
  content: string;
  provider: string | null;
  model_id: string | null;
  fallback_notice: string | null;
  attachments_json?: string | null;
  error: number;
  status: MessageStatus;
  created_at: string;
}

function parseAttachments(raw?: string | null): StoredAttachmentMeta[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? (parsed as StoredAttachmentMeta[]) : undefined;
  } catch {
    return undefined;
  }
}

function rowToMessage(row: MessageRow): StoredChatMessage {
  return {
    id: row.id,
    agentId: row.agent_id,
    chatKey: row.chat_key || undefined,
    seq: Number(row.seq),
    role: row.role,
    content: row.content,
    provider: row.provider ? (row.provider as ProviderId) : undefined,
    modelId: row.model_id ?? undefined,
    fallbackNotice: row.fallback_notice ?? undefined,
    attachments: parseAttachments(row.attachments_json),
    error: Boolean(row.error),
    status: row.status,
    createdAt: row.created_at,
  };
}

export class SqliteMessageRepository implements IMessageRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  listByAgent(agentId: string, limit?: number, chatKey?: string): StoredChatMessage[] {
    const cleanKey = chatKey?.trim() || '';
    if (cleanKey) {
      const defaultKey = `${agentId}::default`;
      const includeLegacy = cleanKey === defaultKey ? 1 : 0;
      if (typeof limit === 'number' && limit > 0) {
        const rows = this.db
          .prepare(
            `SELECT * FROM (
               SELECT * FROM chat_messages
               WHERE agent_id = ? AND (chat_key = ? OR (? = 1 AND chat_key = ''))
               ORDER BY seq DESC LIMIT ?
             ) ORDER BY seq ASC`,
          )
          .all(agentId, cleanKey, includeLegacy, Math.round(limit)) as unknown as MessageRow[];
        return rows.map(rowToMessage);
      }
      const rows = this.db
        .prepare(
          `SELECT * FROM chat_messages
           WHERE agent_id = ? AND (chat_key = ? OR (? = 1 AND chat_key = ''))
           ORDER BY seq ASC`,
        )
        .all(agentId, cleanKey, includeLegacy) as unknown as MessageRow[];
      return rows.map(rowToMessage);
    }
    if (typeof limit === 'number' && limit > 0) {
      const rows = this.db
        .prepare(
          `SELECT * FROM (
             SELECT * FROM chat_messages WHERE agent_id = ? ORDER BY seq DESC LIMIT ?
           ) ORDER BY seq ASC`,
        )
        .all(agentId, Math.round(limit)) as unknown as MessageRow[];
      return rows.map(rowToMessage);
    }
    const rows = this.db
      .prepare('SELECT * FROM chat_messages WHERE agent_id = ? ORDER BY seq ASC')
      .all(agentId) as unknown as MessageRow[];
    return rows.map(rowToMessage);
  }

  append(msg: Omit<StoredChatMessage, 'seq'>): StoredChatMessage {
    return withTransaction(this.db, () => {
      const existing = this.db
        .prepare('SELECT * FROM chat_messages WHERE id = ?')
        .get(msg.id) as unknown as MessageRow | undefined;
      if (existing) {
        return rowToMessage(existing);
      }

      const maxRow = this.db
        .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM chat_messages WHERE agent_id = ?')
        .get(msg.agentId) as { max_seq: number } | undefined;
      const nextSeq = Number(maxRow?.max_seq ?? 0) + 1;

      this.db
        .prepare(`
          INSERT INTO chat_messages
            (id, agent_id, chat_key, seq, role, content, provider, model_id, fallback_notice, attachments_json, error, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          msg.id,
          msg.agentId,
          msg.chatKey?.trim() ?? '',
          nextSeq,
          msg.role,
          msg.content,
          msg.provider ?? null,
          msg.modelId ?? null,
          msg.fallbackNotice ?? null,
          msg.attachments && msg.attachments.length > 0 ? JSON.stringify(msg.attachments) : null,
          msg.error ? 1 : 0,
          msg.status,
          msg.createdAt,
        );

      return {
        ...msg,
        seq: nextSeq,
      };
    });
  }

  updateById(
    id: string,
    patch: Partial<
      Pick<StoredChatMessage, 'content' | 'provider' | 'modelId' | 'fallbackNotice' | 'error' | 'status'>
    >,
  ): StoredChatMessage | null {
    return withTransaction(this.db, () => {
      const row = this.db
        .prepare('SELECT * FROM chat_messages WHERE id = ?')
        .get(id) as unknown as MessageRow | undefined;
      if (!row) return null;

      const next: StoredChatMessage = {
        ...rowToMessage(row),
        content: patch.content !== undefined ? patch.content : row.content,
        provider: patch.provider !== undefined ? patch.provider : (row.provider ? (row.provider as ProviderId) : undefined),
        modelId: patch.modelId !== undefined ? patch.modelId : (row.model_id ?? undefined),
        fallbackNotice:
          patch.fallbackNotice !== undefined ? patch.fallbackNotice : (row.fallback_notice ?? undefined),
        error: patch.error !== undefined ? patch.error : Boolean(row.error),
        status: patch.status !== undefined ? patch.status : row.status,
      };

      this.db
        .prepare(`
          UPDATE chat_messages
          SET content = ?, provider = ?, model_id = ?, fallback_notice = ?, error = ?, status = ?
          WHERE id = ?
        `)
        .run(
          next.content,
          next.provider ?? null,
          next.modelId ?? null,
          next.fallbackNotice ?? null,
          next.error ? 1 : 0,
          next.status,
          id,
        );

      return next;
    });
  }

  clearByAgent(agentId: string, chatKey?: string): number {
    const cleanKey = chatKey?.trim() || '';
    const res = cleanKey
      ? this.db
          .prepare('DELETE FROM chat_messages WHERE agent_id = ? AND chat_key = ?')
          .run(agentId, cleanKey)
      : this.db.prepare('DELETE FROM chat_messages WHERE agent_id = ?').run(agentId);
    return Number(res.changes);
  }

  deleteById(agentId: string, messageId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM chat_messages WHERE agent_id = ? AND id = ?')
      .run(agentId, messageId);
    return Number(res.changes) > 0;
  }

  listRecentAcrossAgents(
    limit = 36,
  ): Array<{ agentName: string; role: 'user' | 'assistant'; content: string; createdAt: string }> {
    const safeLimit = Math.min(80, Math.max(1, Math.round(limit)));
    const rows = this.db
      .prepare(`
        SELECT a.name AS agent_name, m.role, m.content, m.created_at
        FROM chat_messages m
        LEFT JOIN agents a ON a.id = m.agent_id
        WHERE m.error = 0 AND m.content != ''
        ORDER BY m.created_at DESC
        LIMIT ?
      `)
      .all(safeLimit) as unknown as {
        agent_name: string | null;
        role: 'user' | 'assistant';
        content: string;
        created_at: string;
      }[];
    return rows.reverse().map((r) => ({
      agentName: r.agent_name || 'Bot',
      role: r.role,
      content: r.content,
      createdAt: r.created_at,
    }));
  }

  listThreadsByAgent(agentId: string): Array<{
    chatKey: string;
    title: string;
    modelId?: string;
    messageCount: number;
    updatedAt: string;
  }> {
    const defaultKey = `${agentId}::default`;
    const rows = this.db
      .prepare(`
        WITH keyed AS (
          SELECT
            CASE WHEN TRIM(COALESCE(chat_key, '')) = '' THEN ? ELSE TRIM(chat_key) END AS ck,
            seq, role, content, model_id, created_at
          FROM chat_messages
          WHERE agent_id = ?
        ),
        agg AS (
          SELECT
            ck,
            COUNT(*) AS msg_count,
            MAX(created_at) AS updated_at,
            MIN(CASE WHEN role = 'user' AND TRIM(content) != '' THEN seq END) AS first_user_seq,
            MAX(CASE WHEN TRIM(COALESCE(model_id, '')) != '' THEN seq END) AS last_model_seq
          FROM keyed
          GROUP BY ck
        )
        SELECT
          a.ck AS chat_key,
          a.msg_count,
          a.updated_at,
          SUBSTR(u.content, 1, 128) AS first_user_content,
          m.model_id AS last_model_id
        FROM agg a
        LEFT JOIN keyed u ON u.ck = a.ck AND u.seq = a.first_user_seq
        LEFT JOIN keyed m ON m.ck = a.ck AND m.seq = a.last_model_seq
        ORDER BY a.updated_at DESC
      `)
      .all(defaultKey, agentId) as unknown as {
        chat_key: string;
        msg_count: number;
        updated_at: string;
        first_user_content: string | null;
        last_model_id: string | null;
      }[];

    return rows.map((row) => {
      const cleanTitle = (row.first_user_content ?? '').replace(/\s+/g, ' ').trim().slice(0, 64);
      const inferredModel = row.last_model_id?.trim() || row.chat_key.split('::')[1] || undefined;
      return {
        chatKey: row.chat_key,
        title: cleanTitle || 'Nowa rozmowa',
        modelId: inferredModel && inferredModel !== 'default' ? inferredModel : undefined,
        messageCount: Number(row.msg_count),
        updatedAt: row.updated_at,
      };
    });
  }
}


