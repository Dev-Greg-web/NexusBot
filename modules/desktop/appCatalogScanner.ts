import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export type AppSource = 'alias' | 'start_menu' | 'desktop' | 'registry' | 'uwp';

export interface CatalogAppRecord {
  id: string;
  name: string;
  normalized: string;
  target: string;
  source: AppSource;
  launchKind: 'path' | 'uwp' | 'shell';
  appId?: string;
}

export interface ScanCountsBySource {
  alias: number;
  start_menu: number;
  desktop: number;
  registry: number;
  uwp: number;
}

const SKIP_NAME_RE = /uninstall|odinstaluj|readme|help|manual|update|updater|release\s*notes|dokumentacja|pomoc/i;

export function normalizeAppKey(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/\.(lnk|exe|cmd|bat)$/i, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function makeAppId(source: AppSource, normalized: string): string {
  return `${source}:${normalized.replace(/\s+/g, '_')}`;
}

export function shouldSkipAppName(name: string): boolean {
  const clean = name.trim();
  if (!clean || clean.length < 2) return true;
  return SKIP_NAME_RE.test(clean);
}

export async function scanShortcutDir(
  dir: string,
  source: 'start_menu' | 'desktop',
  out: CatalogAppRecord[],
  depth = 0,
): Promise<void> {
  if (depth > 4 || !existsSync(dir)) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await scanShortcutDir(fullPath, source, out, depth + 1);
      continue;
    }
    if (!/\.(lnk|exe)$/i.test(entry.name)) continue;
    const baseName = entry.name.replace(/\.(lnk|exe)$/i, '').trim();
    if (shouldSkipAppName(baseName)) continue;
    const normalized = normalizeAppKey(baseName);
    if (!normalized) continue;
    out.push({
      id: makeAppId(source, normalized),
      name: baseName,
      normalized,
      target: fullPath,
      source,
      launchKind: 'path',
    });
  }
}

function runPowerShellJson(script: string, timeoutMs = 15_000): Promise<unknown[]> {
  return new Promise((resolve) => {
    const ps = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${script}`],
      { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
    );
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      try { ps.kill(); } catch { /* ignore */ }
      resolve([]);
    }, timeoutMs);
    ps.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    ps.on('error', () => { clearTimeout(timer); resolve([]); });
    ps.on('close', () => {
      clearTimeout(timer);
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve([]);
      try {
        const parsed = JSON.parse(raw) as unknown;
        resolve(Array.isArray(parsed) ? parsed : [parsed]);
      } catch {
        resolve([]);
      }
    });
  });
}

export async function scanRegistryApps(): Promise<CatalogAppRecord[]> {
  const script = `
$items = @()
$appPaths = @(
  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*',
  'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*'
)
foreach ($p in $appPaths) {
  Get-ItemProperty -Path $p -ErrorAction SilentlyContinue | ForEach-Object {
    $val = $_.'(default)'
    if ($val) {
      $clean = ($val -replace '^"|"$','').Trim()
      $keyName = [System.IO.Path]::GetFileNameWithoutExtension($_.PSChildName)
      if ($clean -and $keyName) {
        $items += [pscustomobject]@{ name = $keyName; target = $clean }
      }
    }
  }
}
$uninstall = @(
  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
foreach ($p in $uninstall) {
  Get-ItemProperty -Path $p -ErrorAction SilentlyContinue | ForEach-Object {
    $dn = [string]$_.DisplayName
    if ($dn -and $_.SystemComponent -ne 1) {
      $t = ''
      if ($_.DisplayIcon) { $t = ([string]$_.DisplayIcon -replace ',\\s*-?\\d+$','' -replace '^"|"$','').Trim() }
      elseif ($_.InstallLocation) { $t = ([string]$_.InstallLocation -replace '^"|"$','').Trim() }
      if ($t) {
        $items += [pscustomobject]@{ name = $dn.Trim(); target = $t }
      }
    }
  }
}
$items | ConvertTo-Json -Compress -Depth 2
`;
  const rows = await runPowerShellJson(script, 15_000);
  const out: CatalogAppRecord[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as { name?: unknown; target?: unknown };
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    const target = typeof rec.target === 'string' ? rec.target.trim() : '';
    if (!name || !target || shouldSkipAppName(name)) continue;
    const normalized = normalizeAppKey(name);
    if (!normalized) continue;
    out.push({
      id: makeAppId('registry', normalized),
      name,
      normalized,
      target,
      source: 'registry',
      launchKind: 'path',
    });
  }
  return out;
}

export async function scanUwpApps(): Promise<CatalogAppRecord[]> {
  const script = `Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress -Depth 2`;
  const rows = await runPowerShellJson(script, 12_000);
  const out: CatalogAppRecord[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as { Name?: unknown; AppID?: unknown };
    const name = typeof rec.Name === 'string' ? rec.Name.trim() : '';
    const appId = typeof rec.AppID === 'string' ? rec.AppID.trim() : '';
    if (!name || !appId || shouldSkipAppName(name)) continue;
    const normalized = normalizeAppKey(name);
    if (!normalized) continue;
    out.push({
      id: makeAppId('uwp', normalized),
      name,
      normalized,
      target: `shell:AppsFolder\\${appId}`,
      source: 'uwp',
      launchKind: 'uwp',
      appId,
    });
  }
  return out;
}

export async function performFullWindowsAppScan(
  aliases: CatalogAppRecord[],
): Promise<{ apps: CatalogAppRecord[]; countsBySource: ScanCountsBySource }> {
  const home = os.homedir();
  const startDirs = [
    path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  ];
  const desktopDirs = [
    path.join(home, 'Desktop'),
    path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop'),
  ];

  const startMenuRaw: CatalogAppRecord[] = [];
  const desktopRaw: CatalogAppRecord[] = [];
  for (const dir of startDirs) await scanShortcutDir(dir, 'start_menu', startMenuRaw, 0);
  for (const dir of desktopDirs) await scanShortcutDir(dir, 'desktop', desktopRaw, 0);

  const [registryRaw, uwpRaw] = await Promise.all([scanRegistryApps(), scanUwpApps()]);

  const seen = new Set<string>();
  const deduped: CatalogAppRecord[] = [];
  const countsBySource: ScanCountsBySource = { alias: 0, start_menu: 0, desktop: 0, registry: 0, uwp: 0 };

  const allLists: CatalogAppRecord[][] = [aliases, startMenuRaw, desktopRaw, registryRaw, uwpRaw];
  for (const list of allLists) {
    for (const item of list) {
      if (!item.normalized || seen.has(item.normalized)) continue;
      seen.add(item.normalized);
      deduped.push(item);
      countsBySource[item.source] += 1;
    }
  }

  deduped.sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  return { apps: deduped, countsBySource };
}
