import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { getRuntimeConfig } from '../../../shared/config/runtimeMode.ts';
import { handleAppStudioRoutes } from './appStudioRoutes.ts';
import { handleInstantCommandsRoutes } from './instantCommandsRoutes.ts';

export interface ChangelogEntry {
  version: string;
  title: string;
  date: string | null;
  body: string;
}

export interface AppMetaPayload {
  version: string;
  mode: 'local' | 'cloud' | 'demo';
  changelog: string;
  latestReleaseNotes: string | null;
  entries: ChangelogEntry[];
}

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

let cachedVersion: string | null = null;

function resolveRepoFile(filename: string): string | null {
  const candidates = [
    path.resolve(process.cwd(), filename),
    path.resolve(path.dirname(process.argv[1] ?? process.cwd()), '..', filename),
    path.resolve(path.dirname(process.argv[1] ?? process.cwd()), filename),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function getAppVersion(customPkgPath?: string): string {
  if (!customPkgPath && cachedVersion) return cachedVersion;
  try {
    const pkgPath = customPkgPath ?? resolveRepoFile('package.json');
    if (pkgPath && existsSync(pkgPath)) {
      const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown };
      if (typeof parsed.version === 'string' && parsed.version.trim()) {
        const ver = parsed.version.trim().replace(/^v/i, '');
        if (!customPkgPath) cachedVersion = ver;
        return ver;
      }
    }
  } catch {
    // Fallback below
  }
  const envVer = process.env.npm_package_version?.trim().replace(/^v/i, '');
  return envVer || '0.1.0';
}

export function parseChangelog(markdown: string): ChangelogEntry[] {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const entries: ChangelogEntry[] = [];

  let currentHeading: { version: string; title: string; date: string | null } | null = null;
  let bodyLines: string[] = [];

  const flush = () => {
    if (!currentHeading) return;
    entries.push({
      ...currentHeading,
      body: bodyLines.join('\n').trim(),
    });
    currentHeading = null;
    bodyLines = [];
  };

  for (const line of lines) {
    const match = /^##\s+v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\s*[—–-]\s*(.+))?\s*$/.exec(line);
    if (match) {
      flush();
      const version = match[1];
      const tail = (match[2] ?? '').trim();
      const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(tail);
      currentHeading = {
        version,
        title: `v${version}`,
        date: dateMatch ? dateMatch[1] : tail || null,
      };
      continue;
    }
    if (currentHeading) {
      bodyLines.push(line);
    }
  }
  flush();
  return entries;
}

export function readChangelogMarkdown(customPath?: string): string {
  try {
    const filePath = customPath ?? resolveRepoFile('CHANGELOG.md');
    if (filePath && existsSync(filePath)) {
      return readFileSync(filePath, 'utf8').trim();
    }
  } catch {
    // Ignore read failure
  }
  return '';
}

export function buildAppMetaPayload(opts?: { pkgPath?: string; changelogPath?: string }): AppMetaPayload {
  const version = getAppVersion(opts?.pkgPath);
  const changelog = readChangelogMarkdown(opts?.changelogPath);
  const entries = changelog ? parseChangelog(changelog) : [];
  const matching = entries.find((e) => e.version === version) ?? entries[0] ?? null;
  const cfg = getRuntimeConfig();

  return {
    version,
    mode: cfg.isCloud ? 'cloud' : process.env.NEXUS_DEMO_MODE === '1' ? 'demo' : 'local',
    changelog,
    latestReleaseNotes: matching?.body ?? null,
    entries,
  };
}

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

export async function handleAppMetaRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (await handleAppStudioRoutes(method, pathname, req, res, readJsonBody, sendJson)) return true;
  if (await handleInstantCommandsRoutes(method, pathname, req, res, readJsonBody, sendJson)) return true;
  if (method !== 'GET' || pathname !== '/api/app/version') return false;
  sendJson(res, 200, buildAppMetaPayload());
  return true;
}
