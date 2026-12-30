import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export interface PrivateMemoryNote {
  id: string;
  agentId: string;
  content: string;
  category: string;
  relatedTaskId?: string;
  createdAt: string;
  updatedAt: string;
}

interface NoteRow {
  id: string;
  agent_id: string;
  content: string;
  category: string;
  related_task_id: string | null;
  created_at: string;
  updated_at: string;
}

const SECRET_PATTERN = /\b(sk-[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|Bearer\s+[a-zA-Z0-9._-]{20,})\b/;

const rowToNote = (r: NoteRow): PrivateMemoryNote => ({
  id: r.id,
  agentId: r.agent_id,
  content: r.content,
  category: r.category,
  relatedTaskId: r.related_task_id ?? undefined,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export class SqliteAgentMemoryRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  listByAgent(agentId: string, limit = 30): PrivateMemoryNote[] {
    const rows = this.db
      .prepare('SELECT * FROM agent_private_memory WHERE agent_id = ? ORDER BY updated_at DESC LIMIT ?')
      .all(agentId, Math.min(100, Math.max(1, Math.round(limit)))) as unknown as NoteRow[];
    return rows.map(rowToNote);
  }

  addNote(agentId: string, content: string, category = 'note', relatedTaskId?: string): PrivateMemoryNote {
    const clean = content.trim().slice(0, 1200);
    if (!clean) throw new Error('Private memory note cannot be empty.');
    if (SECRET_PATTERN.test(clean)) throw new Error('Blocked private memory write: potential secret detected.');
    const now = new Date().toISOString();
    const id = `pmem-${randomUUID()}`;
    this.db
      .prepare(`INSERT INTO agent_private_memory (id, agent_id, content, category, related_task_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, agentId, clean, category, relatedTaskId ?? null, now, now);
    return { id, agentId, content: clean, category, relatedTaskId, createdAt: now, updatedAt: now };
  }

  updateNote(agentId: string, noteId: string, content: string): PrivateMemoryNote | null {
    const clean = content.trim().slice(0, 1200);
    if (!clean) throw new Error('Private memory note cannot be empty.');
    if (SECRET_PATTERN.test(clean)) throw new Error('Blocked private memory update: potential secret detected.');
    const row = this.db
      .prepare('SELECT * FROM agent_private_memory WHERE id = ? AND agent_id = ?')
      .get(noteId, agentId) as unknown as NoteRow | undefined;
    if (!row) return null;
    const now = new Date().toISOString();
    this.db.prepare('UPDATE agent_private_memory SET content = ?, updated_at = ? WHERE id = ?').run(clean, now, noteId);
    return rowToNote({ ...row, content: clean, updated_at: now });
  }

  deleteNote(agentId: string, noteId: string): boolean {
    return Number(this.db.prepare('DELETE FROM agent_private_memory WHERE id = ? AND agent_id = ?').run(noteId, agentId).changes) > 0;
  }

  buildPrivateMemoryBlock(agentId: string, limit = 10): string | null {
    const notes = this.listByAgent(agentId, limit);
    if (notes.length === 0) return null;
    return [
      '## PRIVATE WORKING MEMORY (agent-specific)',
      ...notes.map((n) => `- [${n.category}] ${n.content}`),
    ].join('\n');
  }
}
