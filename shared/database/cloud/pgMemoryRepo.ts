import { randomUUID } from 'node:crypto';
import type { MemoryCategory, MemoryEntry, MemoryState } from '../../../modules/memory/sqliteMemoryRepo.ts';
import { queryWithRetry } from './pgPool.ts';

export interface MemoryRevision {
  id: string;
  memoryId: string;
  version: number;
  previousContent: string;
  newContent: string;
  changedBy: string;
  createdAt: string;
}

function mapEntry(r: Record<string, unknown>): MemoryEntry {
  return {
    id: String(r.id),
    content: String(r.content),
    enabled: Boolean(Number(r.enabled ?? 1)),
    category: (String(r.category ?? 'global') as MemoryCategory),
    scope: String(r.scope ?? 'global'),
    sourceAgentId: String(r.source_agent_id ?? 'user'),
    relatedTaskId: r.related_task_id ? String(r.related_task_id) : undefined,
    importance: Number(r.importance ?? 5),
    version: Number(r.version ?? 1),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export class PgMemoryRepository {
  async isEnabled(): Promise<boolean> {
    const res = await queryWithRetry<{ enabled: number | string }>(
      'SELECT enabled FROM agent_memory_settings WHERE id = 1 LIMIT 1',
    );
    return res.rows[0] ? Boolean(Number(res.rows[0].enabled)) : true;
  }

  async setEnabled(enabled: boolean): Promise<MemoryState> {
    const now = new Date().toISOString();
    await queryWithRetry(
      `INSERT INTO agent_memory_settings (id, enabled, updated_at)
       VALUES (1, $1, $2)
       ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = EXCLUDED.updated_at`,
      [enabled ? 1 : 0, now],
    );
    return this.getState();
  }

  async getState(): Promise<MemoryState> {
    const [enabled, res] = await Promise.all([
      this.isEnabled(),
      queryWithRetry(
        'SELECT * FROM agent_memory_entries ORDER BY importance DESC, updated_at DESC',
      ),
    ]);
    const entries = res.rows.map(mapEntry);
    const totalChars = entries.reduce((sum, e) => sum + e.content.length, 0);
    return { enabled, entries, totalChars, maxChars: 12000 };
  }

  async addEntry(
    content: string,
    enabled = true,
    meta?: { category?: MemoryCategory; scope?: string; sourceAgentId?: string; relatedTaskId?: string; importance?: number },
  ): Promise<MemoryEntry> {
    const trimmed = content.trim();
    if (!trimmed) throw new Error('Memory entry content cannot be empty.');
    const now = new Date().toISOString();
    const id = `mem-${randomUUID().slice(0, 10)}`;
    const res = await queryWithRetry(
      `INSERT INTO agent_memory_entries
        (id, content, enabled, category, scope, source_agent_id, related_task_id, importance, version, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,$9,$10)
       RETURNING *`,
      [
        id,
        trimmed,
        enabled ? 1 : 0,
        meta?.category ?? 'global',
        meta?.scope ?? 'global',
        meta?.sourceAgentId ?? 'user',
        meta?.relatedTaskId ?? null,
        Math.max(1, Math.min(10, Math.round(meta?.importance ?? 5))),
        now,
        now,
      ],
    );
    return mapEntry(res.rows[0]);
  }

  async updateEntry(
    id: string,
    patch: { content?: string; enabled?: boolean; category?: MemoryCategory; importance?: number; changedBy?: string },
  ): Promise<MemoryEntry | null> {
    const curRes = await queryWithRetry('SELECT * FROM agent_memory_entries WHERE id = $1 LIMIT 1', [id]);
    if (!curRes.rows[0]) return null;
    const cur = mapEntry(curRes.rows[0]);
    const nextContent = patch.content !== undefined ? patch.content.trim() : cur.content;
    if (!nextContent) throw new Error('Memory entry content cannot be empty.');
    const now = new Date().toISOString();
    const contentChanged = nextContent !== cur.content;
    const nextVersion = contentChanged ? cur.version + 1 : cur.version;

    if (contentChanged) {
      await queryWithRetry(
        `INSERT INTO agent_memory_revisions (id, memory_id, version, previous_content, new_content, changed_by, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [`rev-${randomUUID().slice(0, 10)}`, id, cur.version, cur.content, nextContent, patch.changedBy ?? 'user', now],
      );
    }

    const res = await queryWithRetry(
      `UPDATE agent_memory_entries
       SET content = $1, enabled = $2, category = $3, importance = $4, version = $5, updated_at = $6
       WHERE id = $7 RETURNING *`,
      [
        nextContent,
        (patch.enabled ?? cur.enabled) ? 1 : 0,
        patch.category ?? cur.category,
        patch.importance !== undefined ? Math.max(1, Math.min(10, Math.round(patch.importance))) : cur.importance,
        nextVersion,
        now,
        id,
      ],
    );
    return res.rows[0] ? mapEntry(res.rows[0]) : null;
  }

  async deleteEntry(id: string): Promise<boolean> {
    const res = await queryWithRetry('DELETE FROM agent_memory_entries WHERE id = $1', [id]);
    return Number(res.rowCount ?? 0) > 0;
  }

  async clearAll(): Promise<number> {
    const res = await queryWithRetry('DELETE FROM agent_memory_entries');
    return Number(res.rowCount ?? 0);
  }

  async getRevisions(memoryId: string): Promise<MemoryRevision[]> {
    const res = await queryWithRetry(
      'SELECT * FROM agent_memory_revisions WHERE memory_id = $1 ORDER BY version DESC',
      [memoryId],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      memoryId: String(r.memory_id),
      version: Number(r.version),
      previousContent: String(r.previous_content),
      newContent: String(r.new_content),
      changedBy: String(r.changed_by),
      createdAt: String(r.created_at),
    }));
  }

  async search(query: string, limit = 15): Promise<MemoryEntry[]> {
    const q = query.trim();
    if (!q) return (await this.getState()).entries.slice(0, limit);
    const res = await queryWithRetry(
      `SELECT * FROM agent_memory_entries
       WHERE enabled = 1 AND (content ILIKE $1 OR to_tsvector('simple', content) @@ plainto_tsquery('simple', $2))
       ORDER BY importance DESC, updated_at DESC LIMIT $3`,
      [`%${q}%`, q, Math.max(1, Math.min(50, limit))],
    );
    return res.rows.map(mapEntry);
  }

  async buildSelectivePromptBlock(query: string, maxChars = 4000): Promise<string | null> {
    if (!(await this.isEnabled())) return null;
    const entries = query.trim() ? await this.search(query, 20) : (await this.getState()).entries.filter((e) => e.enabled);
    if (entries.length === 0) return null;
    const lines: string[] = [];
    let total = 0;
    for (const e of entries) {
      const line = `- [${e.category}] ${e.content}`;
      if (total + line.length > maxChars) break;
      lines.push(line);
      total += line.length + 1;
    }
    return lines.length > 0 ? lines.join('\n') : null;
  }
}

export class PgAgentMemoryRepository {
  async list(agentId: string, limit = 40) {
    const res = await queryWithRetry(
      'SELECT * FROM agent_private_memory WHERE agent_id = $1 ORDER BY updated_at DESC LIMIT $2',
      [agentId, Math.max(1, Math.min(100, limit))],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      agentId: String(r.agent_id),
      content: String(r.content),
      category: String(r.category ?? 'note'),
      relatedTaskId: r.related_task_id ? String(r.related_task_id) : undefined,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  async add(agentId: string, content: string, category = 'note', relatedTaskId?: string) {
    const trimmed = content.trim();
    if (!trimmed) throw new Error('Private memory content cannot be empty.');
    const now = new Date().toISOString();
    const id = `amem-${randomUUID().slice(0, 10)}`;
    const res = await queryWithRetry(
      `INSERT INTO agent_private_memory (id, agent_id, content, category, related_task_id, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [id, agentId, trimmed, category, relatedTaskId ?? null, now, now],
    );
    const r = res.rows[0];
    return {
      id: String(r.id),
      agentId: String(r.agent_id),
      content: String(r.content),
      category: String(r.category ?? 'note'),
      relatedTaskId: r.related_task_id ? String(r.related_task_id) : undefined,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  async delete(agentId: string, id: string): Promise<boolean> {
    const res = await queryWithRetry('DELETE FROM agent_private_memory WHERE id = $1 AND agent_id = $2', [id, agentId]);
    return Number(res.rowCount ?? 0) > 0;
  }

  async buildPrivateMemoryBlock(agentId: string, maxChars = 2500): Promise<string | null> {
    const items = await this.list(agentId, 25);
    if (items.length === 0) return null;
    const lines: string[] = [];
    let total = 0;
    for (const item of items) {
      const line = `- [${item.category}] ${item.content}`;
      if (total + line.length > maxChars) break;
      lines.push(line);
      total += line.length + 1;
    }
    return lines.length > 0 ? lines.join('\n') : null;
  }
}
