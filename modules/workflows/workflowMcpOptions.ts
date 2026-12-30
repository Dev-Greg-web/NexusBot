import type { DatabaseSync } from 'node:sqlite';
import { ConnectorRepository } from '../connectors/connectorRepo.ts';
import { connectorManager } from '../connectors/connectorManager.ts';
import { MediaVaultRepository } from '../media/vault/mediaVaultRepo.ts';

export interface NotebookOptionItem {
  id: string;
  title: string;
  subtitle?: string;
}

export interface SourceOptionItem {
  id: string;
  title: string;
  type?: string;
}

export interface VaultFileOptionItem {
  id: string;
  filename: string;
  path: string;
  mimeType: string;
  kind: string;
}

const NOTEBOOKS_CACHE_TTL_MS = 60_000;
let notebooksCache: { at: number; items: NotebookOptionItem[]; sourceConnector?: string } | null = null;

export function clearNotebooksCache(): void {
  notebooksCache = null;
}

const EXT_TO_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  md: 'text/markdown',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
};

export function detectSourceTypeAndMime(rawValue: string): {
  sourceType: 'youtube' | 'url' | 'file' | 'text';
  mimeType?: string;
} {
  const val = rawValue.trim();
  if (!val) return { sourceType: 'text' };
  if (/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(val)) {
    return { sourceType: 'youtube' };
  }
  if (/^https?:\/\//i.test(val)) {
    return { sourceType: 'url' };
  }
  const extMatch = val.match(/\.([a-z0-9]{2,5})(?:[?#]|$)/i);
  if (extMatch) {
    const ext = extMatch[1].toLowerCase();
    if (ext in EXT_TO_MIME) {
      return { sourceType: 'file', mimeType: EXT_TO_MIME[ext] };
    }
  }
  return { sourceType: 'text' };
}

function tryParseJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.search(/[{[]/);
    if (start === -1) return null;
    try {
      return JSON.parse(trimmed.slice(start));
    } catch {
      return null;
    }
  }
}

export function normalizeNotebooksList(raw: unknown): NotebookOptionItem[] {
  const parsed = tryParseJson(raw);
  const arr = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? ((parsed as Record<string, unknown>).notebooks ??
         (parsed as Record<string, unknown>).items ??
         (parsed as Record<string, unknown>).data ??
         (parsed as Record<string, unknown>).results ??
         [])
      : [];
  if (!Array.isArray(arr)) return [];

  const out: NotebookOptionItem[] = [];
  for (const entry of arr) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawId = obj.id ?? obj.notebook_id ?? obj.name ?? obj.resourceName;
    if (!rawId) continue;
    const id = String(rawId);
    const title = String(obj.title ?? obj.displayName ?? obj.display_name ?? obj.name ?? id).trim();
    const count = obj.source_count ?? obj.sourceCount ?? (Array.isArray(obj.sources) ? obj.sources.length : undefined);
    const subtitle = count !== undefined ? `${count} źródeł` : undefined;
    out.push({ id, title: title || id, subtitle });
  }
  return out;
}

export function normalizeSourcesList(raw: unknown): SourceOptionItem[] {
  const parsed = tryParseJson(raw);
  const arr = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? ((parsed as Record<string, unknown>).sources ??
         (parsed as Record<string, unknown>).items ??
         (parsed as Record<string, unknown>).data ??
         ((parsed as Record<string, unknown>).notebook as Record<string, unknown> | undefined)?.sources ??
         [])
      : [];
  if (!Array.isArray(arr)) return [];

  const out: SourceOptionItem[] = [];
  for (const entry of arr) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawId = obj.id ?? obj.source_id ?? obj.name;
    if (!rawId) continue;
    const id = String(rawId);
    const title = String(obj.title ?? obj.displayName ?? obj.display_name ?? obj.name ?? id).trim();
    const type = typeof obj.type === 'string' ? obj.type : typeof obj.source_type === 'string' ? obj.source_type : undefined;
    out.push({ id, title: title || id, type });
  }
  return out;
}

function findNotebookConnector(db: DatabaseSync, preferredTools: string[]): { fullTool: string; connectorId: string; rawTool: string } | null {
  const connectors = new ConnectorRepository(db).list().filter((c) => c.enabled);
  const preferredOrder = ['gemini-notebook-mcp', 'google-notebook-official'];
  const sorted = [...connectors].sort((a, b) => {
    const ai = preferredOrder.indexOf(a.id);
    const bi = preferredOrder.indexOf(b.id);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
  for (const tool of preferredTools) {
    for (const c of sorted) {
      if (c.tools.some((t) => t.name === tool)) {
        const prefix = c.kind === 'rest_api' ? 'api_' : 'mcp_';
        return { fullTool: `${prefix}${c.id}_${tool}`, connectorId: c.id, rawTool: tool };
      }
    }
  }
  return null;
}

export async function getWorkflowMcpOptions(
  db: DatabaseSync,
  params: { kind: string; notebookId?: string; refresh?: boolean },
): Promise<Record<string, unknown>> {
  if (params.kind === 'vault_files') {
    const assets = new MediaVaultRepository(db).list({ limit: 100 });
    const items: VaultFileOptionItem[] = assets.map((a) => ({
      id: a.id,
      filename: a.filename,
      path: a.relativePath,
      mimeType: a.mimeType,
      kind: a.kind,
    }));
    return { items };
  }

  if (params.kind === 'notebooks') {
    if (!params.refresh && notebooksCache && Date.now() - notebooksCache.at < NOTEBOOKS_CACHE_TTL_MS) {
      return { items: notebooksCache.items, sourceConnector: notebooksCache.sourceConnector, cached: true };
    }
    const found = findNotebookConnector(db, ['notebook_list', 'list_notebooks']);
    if (!found) return { items: [], warning: 'Brak aktywnego konektora NotebookLM.' };
    const res = await connectorManager.callConnectorTool(db, found.fullTool, {});
    if (!res.ok) return { items: [], sourceConnector: found.connectorId, error: res.error };
    const items = normalizeNotebooksList(res.text);
    notebooksCache = { at: Date.now(), items, sourceConnector: found.connectorId };
    return { items, sourceConnector: found.connectorId };
  }

  if (params.kind === 'sources') {
    const nbId = (params.notebookId ?? '').trim();
    if (!nbId) return { items: [] };
    const found = findNotebookConnector(db, ['source_list', 'list_sources', 'notebook_get']);
    if (!found) return { items: [], warning: 'Brak aktywnego konektora NotebookLM.' };
    const args = found.rawTool === 'list_sources' ? { parent: nbId } : { notebook_id: nbId };
    const res = await connectorManager.callConnectorTool(db, found.fullTool, args);
    if (!res.ok) return { items: [], sourceConnector: found.connectorId, error: res.error };
    return { items: normalizeSourcesList(res.text), sourceConnector: found.connectorId };
  }

  return { items: [] };
}
