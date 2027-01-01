import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { CinematicSceneIRSchema, type CinematicSceneIR } from './sceneIrSchema.ts';

const SAFE_PROJECT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/;

export interface ProjectStoreOptions {
  baseDir?: string;
}

export interface VideoProjectMeta {
  lastRenderAssetId?: string;
  previewUrl?: string;
  downloadUrl?: string;
  updatedAt?: string;
}

export interface VideoProjectListItem {
  projectId: string;
  filePath: string;
  title: string;
  sceneCount: number;
  durationSec: number;
  aspect: string;
  profile: string;
  updatedAt: string;
  lastRenderAssetId?: string;
  previewUrl?: string;
}

export interface SavedVideoProject {
  projectId: string;
  projectDir: string;
  filePath: string;
  schemaVersion: 1 | 2;
  savedAt: string;
}

export function resolveVideoProjectsDir(opts?: ProjectStoreOptions): string {
  return path.resolve(opts?.baseDir ?? path.join(process.cwd(), 'data', 'video-projects'));
}

function resolveProjectPaths(
  projectId: string,
  opts?: ProjectStoreOptions,
): { rootDir: string; projectDir: string; filePath: string; metaPath: string } {
  if (!SAFE_PROJECT_ID_RE.test(projectId)) {
    throw new Error(`Invalid video projectId: "${projectId}"`);
  }
  const rootDir = resolveVideoProjectsDir(opts);
  const projectDir = validateApprovedPath(path.join(rootDir, projectId), [rootDir]);
  const filePath = validateApprovedPath(path.join(projectDir, 'project.json'), [rootDir]);
  const metaPath = validateApprovedPath(path.join(projectDir, 'meta.json'), [rootDir]);
  return { rootDir, projectDir, filePath, metaPath };
}

export function saveVideoProjectMeta(
  projectId: string,
  meta: VideoProjectMeta,
  opts?: ProjectStoreOptions,
): VideoProjectMeta {
  const { projectDir, metaPath } = resolveProjectPaths(projectId, opts);
  const existing = loadVideoProjectMeta(projectId, opts) ?? {};
  const merged: VideoProjectMeta = {
    ...existing,
    ...meta,
    updatedAt: meta.updatedAt ?? new Date().toISOString(),
  };
  fs.mkdirSync(projectDir, { recursive: true });
  const tmpFile = `${metaPath}.${randomUUID().slice(0, 8)}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(merged, null, 2), 'utf8');
  fs.renameSync(tmpFile, metaPath);
  return merged;
}

export function loadVideoProjectMeta(
  projectId: string,
  opts?: ProjectStoreOptions,
): VideoProjectMeta | null {
  const { metaPath } = resolveProjectPaths(projectId, opts);
  if (!fs.existsSync(metaPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf8')) as VideoProjectMeta;
  } catch {
    return null;
  }
}

export function saveVideoProject(
  projectId: string,
  ir: CinematicSceneIR,
  opts?: ProjectStoreOptions,
): SavedVideoProject {
  const { projectDir, filePath } = resolveProjectPaths(projectId, opts);
  const validated = CinematicSceneIRSchema.parse({
    ...ir,
    projectId: ir.projectId ?? (isUuid(projectId) ? projectId : undefined),
    schemaVersion: ir.schemaVersion ?? 2,
  });

  fs.mkdirSync(projectDir, { recursive: true });
  const tmpFile = `${filePath}.${randomUUID().slice(0, 8)}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(validated, null, 2), 'utf8');
  fs.renameSync(tmpFile, filePath);

  return {
    projectId,
    projectDir,
    filePath,
    schemaVersion: validated.schemaVersion ?? 2,
    savedAt: new Date().toISOString(),
  };
}

export function loadVideoProject(
  projectId: string,
  opts?: ProjectStoreOptions,
): CinematicSceneIR | null {
  const { filePath } = resolveProjectPaths(projectId, opts);
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw) as unknown;
  const result = CinematicSceneIRSchema.safeParse(parsed);
  if (!result.success) {
    const details = result.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`).join('; ');
    throw new Error(`Corrupt video project "${projectId}": ${details}`);
  }
  return result.data;
}

export function listVideoProjects(opts?: ProjectStoreOptions): VideoProjectListItem[] {
  const rootDir = resolveVideoProjectsDir(opts);
  if (!fs.existsSync(rootDir)) return [];
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  const out: VideoProjectListItem[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !SAFE_PROJECT_ID_RE.test(entry.name)) continue;
    const filePath = path.join(rootDir, entry.name, 'project.json');
    if (!fs.existsSync(filePath)) continue;
    const stat = fs.statSync(filePath);
    const meta = loadVideoProjectMeta(entry.name, opts);
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<CinematicSceneIR>;
      out.push({
        projectId: entry.name,
        filePath,
        title: parsed.project?.title?.trim() || 'Bez tytułu',
        sceneCount: Array.isArray(parsed.scenes) ? parsed.scenes.length : 0,
        durationSec: typeof parsed.project?.durationSec === 'number' ? parsed.project.durationSec : 12,
        aspect: parsed.project?.aspect ?? '9:16',
        profile: parsed.project?.profile ?? 'standard_1080p',
        updatedAt: meta?.updatedAt ?? stat.mtime.toISOString(),
        lastRenderAssetId: meta?.lastRenderAssetId,
        previewUrl: meta?.previewUrl,
      });
    } catch {
      out.push({
        projectId: entry.name,
        filePath,
        title: 'Projekt uszkodzony',
        sceneCount: 0,
        durationSec: 0,
        aspect: '9:16',
        profile: 'standard_1080p',
        updatedAt: stat.mtime.toISOString(),
      });
    }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function deleteVideoProject(projectId: string, opts?: ProjectStoreOptions): boolean {
  const { rootDir, projectDir } = resolveProjectPaths(projectId, opts);
  if (!fs.existsSync(projectDir)) return false;
  fs.rmSync(validateApprovedPath(projectDir, [rootDir]), { recursive: true, force: true });
  return true;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
