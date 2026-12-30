import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export interface CustomSkillRecord {
  id: string;
  name: string;
  command: string;
  description: string;
  tools: string[];
  instructions: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export function parseSkillMarkdown(markdown: string): Omit<CustomSkillRecord, 'id' | 'enabled' | 'createdAt' | 'updatedAt'> {
  const trimmed = markdown.trim();
  const match = trimmed.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) {
    return { name: 'Custom Skill', command: '/custom', description: '', tools: [], instructions: trimmed };
  }
  const frontmatter = match[1];
  const body = match[2].trim();
  const fields: Record<string, string> = {};
  for (const line of frontmatter.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    fields[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
  }
  const rawCmd = fields.command || fields.name || 'custom';
  const command = rawCmd.startsWith('/') ? rawCmd : `/${rawCmd}`;
  const tools = fields.tools
    ? fields.tools.replace(/^\[|\]$/g, '').split(',').map((t) => t.trim()).filter(Boolean)
    : [];
  return {
    name: fields.name || command.slice(1),
    command,
    description: fields.description || '',
    tools,
    instructions: body,
  };
}

export class CustomSkillRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  list(): CustomSkillRecord[] {
    const rows = this.db.prepare('SELECT * FROM custom_skills ORDER BY command ASC').all() as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      command: String(r.command),
      description: String(r.description ?? ''),
      tools: (() => { try { return JSON.parse(String(r.tools_json ?? '[]')) as string[]; } catch { return []; } })(),
      instructions: String(r.instructions),
      enabled: Boolean(r.enabled),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  create(input: { name: string; command: string; description?: string; tools?: string[]; instructions: string }): CustomSkillRecord {
    const id = `skill-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const cmd = input.command.trim().startsWith('/') ? input.command.trim() : `/${input.command.trim()}`;
    this.db.prepare(`
      INSERT INTO custom_skills (id, name, command, description, tools_json, instructions, enabled, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, input.name.trim(), cmd, input.description ?? '', JSON.stringify(input.tools ?? []), input.instructions, now, now);
    return this.list().find((s) => s.id === id)!;
  }

  delete(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM custom_skills WHERE id = ?').run(id).changes) > 0;
  }
}
