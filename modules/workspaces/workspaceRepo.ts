import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export interface WorkspaceRecord {
  id: string;
  name: string;
  icon: string;
  color: string;
  defaultDir: string | null;
  defaultNotebookId: string | null;
  favoriteBotIds: string[];
  memoryTag: string | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertWorkspaceInput {
  id?: string;
  name: string;
  icon?: string;
  color?: string;
  defaultDir?: string | null;
  defaultNotebookId?: string | null;
  favoriteBotIds?: string[];
  memoryTag?: string | null;
}

interface WorkspaceRow {
  id: string;
  name: string;
  icon: string;
  color: string;
  default_dir: string | null;
  default_notebook_id: string | null;
  favorite_bot_ids_json: string;
  memory_tag: string | null;
  is_default: number;
  created_at: string;
  updated_at: string;
}

function rowToWorkspace(row: WorkspaceRow): WorkspaceRecord {
  let favoriteBotIds: string[] = [];
  try {
    const parsed = JSON.parse(row.favorite_bot_ids_json || '[]');
    if (Array.isArray(parsed)) favoriteBotIds = parsed.map(String);
  } catch {
    favoriteBotIds = [];
  }
  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    color: row.color,
    defaultDir: row.default_dir,
    defaultNotebookId: row.default_notebook_id,
    favoriteBotIds,
    memoryTag: row.memory_tag,
    isDefault: row.is_default === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function ensureStarterWorkspaces(db: DatabaseSync): void {
  const now = new Date().toISOString();
  const starters: Array<{
    id: string;
    name: string;
    icon: string;
    color: string;
    defaultDir: string | null;
    favoriteBotIds: string[];
    memoryTag: string;
    isDefault: number;
  }> = [
    {
      id: 'ws-general',
      name: 'Ogólny',
      icon: 'compass',
      color: '#3B82F6',
      defaultDir: null,
      favoriteBotIds: ['nexus-orchestrator', 'atlas-researcher', 'inbox-manager'],
      memoryTag: 'general',
      isDefault: 1,
    },
    {
      id: 'ws-dev',
      name: 'Dev / Kod',
      icon: 'code',
      color: '#10B981',
      defaultDir: process.cwd(),
      favoriteBotIds: ['forge-coder', 'nexus-orchestrator', 'desktop-pilot'],
      memoryTag: 'dev',
      isDefault: 0,
    },
    {
      id: 'ws-media',
      name: 'Wideo & Rolki',
      icon: 'film',
      color: '#F43F5E',
      defaultDir: null,
      favoriteBotIds: ['flow-director', 'growth-strategist', 'office-maker'],
      memoryTag: 'media',
      isDefault: 0,
    },
    {
      id: 'ws-study',
      name: 'Nauka & Research',
      icon: 'book',
      color: '#8B5CF6',
      defaultDir: null,
      favoriteBotIds: ['school-tutor', 'atlas-researcher', 'knowledge-keeper'],
      memoryTag: 'study',
      isDefault: 0,
    },
  ];

  const stmt = db.prepare(
    `INSERT OR IGNORE INTO workspaces
       (id, name, icon, color, default_dir, default_notebook_id, favorite_bot_ids_json, memory_tag, is_default, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
  );
  for (const s of starters) {
    stmt.run(
      s.id,
      s.name,
      s.icon,
      s.color,
      s.defaultDir,
      JSON.stringify(s.favoriteBotIds),
      s.memoryTag,
      s.isDefault,
      now,
      now,
    );
  }
}

export function listWorkspaces(db: DatabaseSync): WorkspaceRecord[] {
  const rows = db
    .prepare('SELECT * FROM workspaces ORDER BY is_default DESC, created_at ASC')
    .all() as unknown as WorkspaceRow[];
  return rows.map(rowToWorkspace);
}

export function getWorkspaceById(db: DatabaseSync, id: string): WorkspaceRecord | null {
  const row = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id) as WorkspaceRow | undefined;
  return row ? rowToWorkspace(row) : null;
}

export function createWorkspace(db: DatabaseSync, input: UpsertWorkspaceInput): WorkspaceRecord {
  const id = input.id?.trim() || `ws-${randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO workspaces
       (id, name, icon, color, default_dir, default_notebook_id, favorite_bot_ids_json, memory_tag, is_default, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  ).run(
    id,
    input.name.trim() || 'Nowa przestrzeń',
    input.icon?.trim() || 'folder',
    input.color?.trim() || '#3B82F6',
    input.defaultDir?.trim() || null,
    input.defaultNotebookId?.trim() || null,
    JSON.stringify(input.favoriteBotIds ?? []),
    input.memoryTag?.trim() || null,
    now,
    now,
  );
  return getWorkspaceById(db, id)!;
}

export function updateWorkspace(
  db: DatabaseSync,
  id: string,
  patch: Partial<UpsertWorkspaceInput>,
): WorkspaceRecord | null {
  const existing = getWorkspaceById(db, id);
  if (!existing) return null;
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE workspaces
     SET name = ?, icon = ?, color = ?, default_dir = ?, default_notebook_id = ?, favorite_bot_ids_json = ?, memory_tag = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.name !== undefined ? (patch.name.trim() || existing.name) : existing.name,
    patch.icon !== undefined ? (patch.icon.trim() || existing.icon) : existing.icon,
    patch.color !== undefined ? (patch.color.trim() || existing.color) : existing.color,
    patch.defaultDir !== undefined ? (patch.defaultDir?.trim() || null) : existing.defaultDir,
    patch.defaultNotebookId !== undefined ? (patch.defaultNotebookId?.trim() || null) : existing.defaultNotebookId,
    patch.favoriteBotIds !== undefined ? JSON.stringify(patch.favoriteBotIds) : JSON.stringify(existing.favoriteBotIds),
    patch.memoryTag !== undefined ? (patch.memoryTag?.trim() || null) : existing.memoryTag,
    now,
    id,
  );
  return getWorkspaceById(db, id);
}

export function deleteWorkspace(db: DatabaseSync, id: string): { ok: boolean; error?: string; status?: number } {
  const existing = getWorkspaceById(db, id);
  if (!existing) return { ok: false, error: 'Przestrzeń nie istnieje.', status: 404 };
  if (existing.isDefault) {
    return { ok: false, error: 'Nie można usunąć domyślnej przestrzeni.', status: 400 };
  }
  db.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
  return { ok: true };
}
