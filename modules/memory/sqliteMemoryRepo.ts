import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export const MAX_MEMORY_CHARS = 4000;
const MAX_ENTRY_CHARS = 1000;
const SECRET_PATTERN = /\b(sk-[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|Bearer\s+[a-zA-Z0-9._-]{20,})\b/;

export type MemoryCategory =
  | 'global'
  | 'project'
  | 'task'
  | 'decision'
  | 'discovery'
  | 'collaboration'
  | 'preference';

export interface MemoryEntry {
  id: string;
  content: string;
  enabled: boolean;
  category: MemoryCategory;
  scope: string;
  sourceAgentId: string;
  relatedTaskId?: string;
  importance: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryState {
  enabled: boolean;
  entries: MemoryEntry[];
  totalChars: number;
  maxChars: number;
}

interface EntryRow {
  id: string;
  content: string;
  enabled: number;
  category?: string | null;
  scope?: string | null;
  source_agent_id?: string | null;
  related_task_id?: string | null;
  importance?: number | null;
  version?: number | null;
  created_at: string;
  updated_at: string;
}

const VALID_CATEGORIES = new Set<string>([
  'global', 'project', 'task', 'decision', 'discovery', 'collaboration', 'preference',
]);

function rowToEntry(row: EntryRow): MemoryEntry {
  return {
    id: row.id,
    content: row.content,
    enabled: Boolean(row.enabled),
    category: row.category && VALID_CATEGORIES.has(row.category) ? (row.category as MemoryCategory) : 'global',
    scope: row.scope || 'global',
    sourceAgentId: row.source_agent_id || 'user',
    relatedTaskId: row.related_task_id ?? undefined,
    importance: Number(row.importance ?? 5),
    version: Number(row.version ?? 1),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SqliteMemoryRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  isEnabled(): boolean {
    const row = this.db.prepare('SELECT enabled FROM agent_memory_settings WHERE id = 1').get() as { enabled: number } | undefined;
    return row ? Boolean(row.enabled) : true;
  }

  setEnabled(enabled: boolean): MemoryState {
    this.db
      .prepare(`INSERT INTO agent_memory_settings (id, enabled, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`)
      .run(enabled ? 1 : 0, new Date().toISOString());
    return this.getState();
  }

  getState(): MemoryState {
    const rows = this.db.prepare('SELECT * FROM agent_memory_entries ORDER BY importance DESC, created_at ASC').all() as unknown as EntryRow[];
    const entries = rows.map(rowToEntry);
    const totalChars = entries.filter((e) => e.enabled).reduce((sum, e) => sum + e.content.length, 0);
    return { enabled: this.isEnabled(), entries, totalChars, maxChars: MAX_MEMORY_CHARS };
  }

  addEntry(
    content: string,
    enabled = true,
    meta?: { category?: MemoryCategory; scope?: string; sourceAgentId?: string; relatedTaskId?: string; importance?: number },
  ): MemoryEntry {
    const trimmed = content.trim().slice(0, MAX_ENTRY_CHARS);
    if (!trimmed) throw new Error('Memory entry cannot be empty.');
    if (SECRET_PATTERN.test(trimmed)) throw new Error('Blocked memory write: potential API key or secret detected.');
    const now = new Date().toISOString();
    const id = `mem-${randomUUID()}`;
    const category: MemoryCategory = meta?.category && VALID_CATEGORIES.has(meta.category) ? meta.category : 'global';
    const scope = meta?.scope?.trim() || 'global';
    const sourceAgentId = meta?.sourceAgentId?.trim() || 'user';
    const importance = Math.min(10, Math.max(1, Math.round(meta?.importance ?? 5)));

    this.db
      .prepare(`
        INSERT INTO agent_memory_entries
          (id, content, enabled, category, scope, source_agent_id, related_task_id, importance, version, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `)
      .run(id, trimmed, enabled ? 1 : 0, category, scope, sourceAgentId, meta?.relatedTaskId ?? null, importance, now, now);

    return { id, content: trimmed, enabled, category, scope, sourceAgentId, relatedTaskId: meta?.relatedTaskId, importance, version: 1, createdAt: now, updatedAt: now };
  }

  updateEntry(
    id: string,
    patch: { content?: string; enabled?: boolean; category?: MemoryCategory; importance?: number; changedBy?: string },
  ): MemoryEntry | null {
    const row = this.db.prepare('SELECT * FROM agent_memory_entries WHERE id = ?').get(id) as unknown as EntryRow | undefined;
    if (!row) return null;
    const nextContent = patch.content !== undefined ? patch.content.trim().slice(0, MAX_ENTRY_CHARS) : row.content;
    if (!nextContent) throw new Error('Memory entry cannot be empty.');
    if (SECRET_PATTERN.test(nextContent)) throw new Error('Blocked memory update: potential API key or secret detected.');
    const nextEnabled = patch.enabled !== undefined ? patch.enabled : Boolean(row.enabled);
    const nextCategory = patch.category && VALID_CATEGORIES.has(patch.category) ? patch.category : (row.category || 'global');
    const nextImportance = patch.importance !== undefined ? Math.min(10, Math.max(1, Math.round(patch.importance))) : Number(row.importance ?? 5);
    const contentChanged = nextContent !== row.content;
    const nextVersion = Number(row.version ?? 1) + (contentChanged ? 1 : 0);
    const now = new Date().toISOString();

    if (contentChanged) {
      this.db
        .prepare(`
          INSERT INTO agent_memory_revisions (id, memory_id, version, previous_content, new_content, changed_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        .run(`rev-${randomUUID()}`, id, nextVersion, row.content, nextContent, patch.changedBy || 'user', now);
    }

    this.db
      .prepare('UPDATE agent_memory_entries SET content = ?, enabled = ?, category = ?, importance = ?, version = ?, updated_at = ? WHERE id = ?')
      .run(nextContent, nextEnabled ? 1 : 0, nextCategory, nextImportance, nextVersion, now, id);

    return rowToEntry({ ...row, content: nextContent, enabled: nextEnabled ? 1 : 0, category: nextCategory, importance: nextImportance, version: nextVersion, updated_at: now });
  }

  getRevisions(memoryId: string): Array<{ id: string; version: number; previousContent: string; newContent: string; changedBy: string; createdAt: string }> {
    const rows = this.db
      .prepare('SELECT id, version, previous_content, new_content, changed_by, created_at FROM agent_memory_revisions WHERE memory_id = ? ORDER BY version DESC')
      .all(memoryId) as { id: string; version: number; previous_content: string; new_content: string; changed_by: string; created_at: string }[];
    return rows.map((r) => ({ id: r.id, version: Number(r.version), previousContent: r.previous_content, newContent: r.new_content, changedBy: r.changed_by, createdAt: r.created_at }));
  }

  searchRelevant(query: string, opts?: { scope?: string; limit?: number }): MemoryEntry[] {
    const limit = Math.min(40, Math.max(1, opts?.limit ?? 16));
    const tokens = query
      .toLowerCase()
      .replace(/[^a-z0-9ąęćłńóśźż_-]+/gi, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3);

    // Attempt SQLite FTS5 BM25 ranked search when available
    if (tokens.length > 0) {
      try {
        const ftsQuery = tokens.slice(0, 12).map((t) => `"${t.replace(/"/g, '')}"*`).join(' OR ');
        const nowMs = Date.now();
        const rows = this.db
          .prepare(`
            SELECT e.*, bm25(agent_memory_fts) AS rank
            FROM agent_memory_fts
            JOIN agent_memory_entries e ON e.id = agent_memory_fts.memory_id
            WHERE agent_memory_fts MATCH ? AND e.enabled = 1
            ORDER BY rank ASC
            LIMIT ?
          `)
          .all(ftsQuery, limit * 3) as unknown as Array<EntryRow & { rank: number }>;

        if (rows.length > 0) {
          const filtered = opts?.scope
            ? rows.filter((r) => (r.scope ?? 'global') === 'global' || r.scope === opts.scope)
            : rows;
          const scored = filtered.map((r) => {
            const entry = rowToEntry(r);
            const ageDays = Math.max(0, (nowMs - Date.parse(entry.updatedAt || entry.createdAt)) / 86_400_000);
            const recencyBoost = Number.isFinite(ageDays) ? Math.max(0, 2 - ageDays / 15) : 0;
            // FTS5 bm25() returns negative scores where lower is better
            const bm25Score = Number.isFinite(r.rank) ? -r.rank : 0;
            const totalScore = bm25Score * 2 + entry.importance * 0.5 + recencyBoost;
            return { entry, totalScore };
          });
          return scored
            .sort((a, b) => b.totalScore - a.totalScore)
            .slice(0, limit)
            .map((s) => s.entry);
        }
      } catch {
        // Fallback to keyword scoring below if FTS5 table isn't present in a minimal test DB
      }
    }

    const all = this.getState().entries.filter((e) => e.enabled);
    const filtered = opts?.scope ? all.filter((e) => e.scope === 'global' || e.scope === opts.scope) : all;
    if (tokens.length === 0) return filtered.slice(0, limit);
    const scored = filtered.map((entry) => {
      const text = `${entry.category} ${entry.content}`.toLowerCase();
      let score = entry.importance * 0.5;
      for (const tok of tokens) if (text.includes(tok)) score += 3;
      return { entry, score };
    });
    return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.entry);
  }

  annotateSignals(entries: MemoryEntry[], staleAfterDays = 30): Array<MemoryEntry & { isStale: boolean; potentialContradictions: string[] }> {
    const nowMs = Date.now();
    const negationRe = /\b(not|never|no|avoid|disabled|don't|do not|nie|nigdy|wyłączon\w*|brak)\b/i;
    const stopWords = new Set(['the', 'and', 'for', 'that', 'with', 'this', 'from', 'are', 'was', 'have', 'not', 'jest', 'nie', 'oraz', 'dla', 'jako']);
    const tokenize = (s: string) =>
      new Set(
        s.toLowerCase()
          .replace(/[^a-z0-9ąęćłńóśźż]+/gi, ' ')
          .split(/\s+/)
          .filter((t) => t.length >= 4 && !stopWords.has(t)),
      );

    const tokenSets = entries.map((e) => tokenize(e.content));
    const negFlags = entries.map((e) => negationRe.test(e.content));

    return entries.map((entry, idx) => {
      const updatedMs = Date.parse(entry.updatedAt || entry.createdAt);
      const isStale = Number.isFinite(updatedMs) && (nowMs - updatedMs) / 86_400_000 > staleAfterDays;
      const potentialContradictions: string[] = [];
      if (entry.enabled) {
        const myTokens = tokenSets[idx];
        for (let j = 0; j < entries.length; j++) {
          if (j === idx || !entries[j].enabled) continue;
          if (entries[j].scope !== entry.scope || entries[j].category !== entry.category) continue;
          if (negFlags[idx] === negFlags[j]) continue;
          let overlap = 0;
          for (const t of myTokens) if (tokenSets[j].has(t)) overlap++;
          if (overlap >= 3) potentialContradictions.push(entries[j].id);
        }
      }
      return { ...entry, isStale, potentialContradictions };
    });
  }

  deleteEntry(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM agent_memory_entries WHERE id = ?').run(id).changes) > 0;
  }

  clearAll(): number {
    return Number(this.db.prepare('DELETE FROM agent_memory_entries').run().changes);
  }

  buildPromptBlock(): string | null {
    return this.buildSelectivePromptBlock();
  }

  buildSelectivePromptBlock(query?: string): string | null {
    if (!this.isEnabled()) return null;
    const selected = query?.trim()
      ? this.searchRelevant(query, { limit: 20 })
      : this.getState().entries.filter((e) => e.enabled && e.content.trim());
    if (selected.length === 0) return null;
    const header = '## SHARED AGENT MEMORY (identical across all bots & models)';
    const lines: string[] = [header];
    let used = header.length;
    for (const entry of selected) {
      const tag = entry.category !== 'global' ? `[${entry.category}] ` : '';
      const src = entry.sourceAgentId !== 'user' ? ` (src:${entry.sourceAgentId})` : '';
      const line = `- ${tag}${entry.content.trim()}${src}`;
      if (used + line.length + 1 > MAX_MEMORY_CHARS) break;
      lines.push(line);
      used += line.length + 1;
    }
    return lines.length > 1 ? lines.join('\n') : null;
  }
}
