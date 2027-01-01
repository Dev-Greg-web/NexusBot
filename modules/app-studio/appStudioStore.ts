import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeFileAtomicSyncWithRetry } from '../../shared/utils/atomicWrite.ts';
import { getAppStudioTemplate } from './appStudioTemplates.ts';

export interface AppStudioVersion {
  version: number;
  prompt: string;
  html: string;
  createdAt: string;
}

export interface AppStudioProject {
  id: string;
  title: string;
  templateId: string;
  currentVersion: number;
  versions: AppStudioVersion[];
  createdAt: string;
  updatedAt: string;
}

function getStorePath(): string {
  return process.env.NEXUS_APP_STUDIO_PATH?.trim() || path.resolve(process.cwd(), 'data', 'app-studio-projects.json');
}

function readAll(): AppStudioProject[] {
  const filePath = getStorePath();
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
    return Array.isArray(parsed) ? (parsed as AppStudioProject[]) : [];
  } catch {
    return [];
  }
}

function writeAll(projects: AppStudioProject[]): void {
  const filePath = getStorePath();
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileAtomicSyncWithRetry(filePath, JSON.stringify(projects, null, 2));
}

export function listAppStudioProjects(): AppStudioProject[] {
  return readAll().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getAppStudioProject(id: string): AppStudioProject | null {
  return readAll().find((p) => p.id === id) ?? null;
}

export function createAppStudioProject(input: {
  title?: string;
  templateId?: string;
  html?: string;
}): AppStudioProject {
  const tpl = getAppStudioTemplate(input.templateId ?? 'calculator');
  const now = new Date().toISOString();
  const project: AppStudioProject = {
    id: `app-${crypto.randomUUID().slice(0, 8)}`,
    title: input.title?.trim() || tpl.name,
    templateId: tpl.id,
    currentVersion: 1,
    versions: [{ version: 1, prompt: `Starter: ${tpl.name}`, html: input.html?.trim() || tpl.html, createdAt: now }],
    createdAt: now,
    updatedAt: now,
  };
  writeAll([project, ...readAll()]);
  return project;
}

export function addAppStudioVersion(id: string, prompt: string, html: string): AppStudioProject | null {
  const all = readAll();
  const idx = all.findIndex((p) => p.id === id);
  if (idx < 0) return null;
  const project = all[idx];
  const nextVersion = project.versions.reduce((max, v) => Math.max(max, v.version), 0) + 1;
  const now = new Date().toISOString();
  const updated: AppStudioProject = {
    ...project,
    currentVersion: nextVersion,
    versions: [...project.versions, { version: nextVersion, prompt, html, createdAt: now }],
    updatedAt: now,
  };
  all[idx] = updated;
  writeAll(all);
  return updated;
}

export function restoreAppStudioVersion(id: string, targetVersion: number): AppStudioProject | null {
  const all = readAll();
  const idx = all.findIndex((p) => p.id === id);
  if (idx < 0) return null;
  const project = all[idx];
  if (!project.versions.some((v) => v.version === targetVersion)) return null;
  const updated: AppStudioProject = {
    ...project,
    currentVersion: targetVersion,
    updatedAt: new Date().toISOString(),
  };
  all[idx] = updated;
  writeAll(all);
  return updated;
}

export function deleteAppStudioProject(id: string): boolean {
  const all = readAll();
  const next = all.filter((p) => p.id !== id);
  if (next.length === all.length) return false;
  writeAll(next);
  return true;
}

export function extractHtmlBlock(raw: string): string {
  const fenced = raw.match(/```html\s*([\s\S]*?)```/i) ?? raw.match(/```\s*(<!doctype[\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  if (/<!doctype\s+html|<html\b/i.test(raw)) return raw.trim();
  return raw.trim();
}
