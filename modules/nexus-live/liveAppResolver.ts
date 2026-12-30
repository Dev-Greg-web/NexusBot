import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ALLOWED_APPS: Record<string, string> = {
  notepad: 'notepad.exe',
  notatnik: 'notepad.exe',
  calc: 'calc.exe',
  kalkulator: 'calc.exe',
  explorer: 'explorer.exe',
  chrome: 'chrome.exe',
  msedge: 'msedge.exe',
  edge: 'msedge.exe',
  code: 'code',
  vscode: 'code',
  cmd: 'cmd.exe',
  powershell: 'powershell.exe',
};

const APP_SEARCH_DIRS = [
  path.join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  path.join(process.env.PROGRAMDATA ?? 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  path.join(os.homedir(), 'Desktop'),
];

let cachedInstalledApps: Array<{ name: string; path: string }> | null = null;

export function scanInstalledShortcuts(): Array<{ name: string; path: string }> {
  if (cachedInstalledApps) return cachedInstalledApps;
  const results: Array<{ name: string; path: string }> = [];
  const seen = new Set<string>();
  const walk = (dir: string, depth = 0) => {
    if (depth > 3 || !dir || !fs.existsSync(dir)) return;
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && /\.(lnk|url)$/i.test(entry.name)) {
        const cleanName = entry.name.replace(/\.(lnk|url)$/i, '').replace(/\s*-\s*(shortcut|skrót)$/i, '').trim();
        const key = cleanName.toLowerCase();
        if (cleanName && !/uninstall|odinstaluj|help|readme/i.test(cleanName) && !seen.has(key)) {
          seen.add(key);
          results.push({ name: cleanName, path: full });
        }
      } else if (entry.isDirectory()) {
        walk(full, depth + 1);
      }
    }
  };
  for (const d of APP_SEARCH_DIRS) walk(d);
  cachedInstalledApps = results;
  return results;
}

export function listInstalledAppNames(maxCount = 30): string[] {
  return scanInstalledShortcuts().slice(0, maxCount).map((a) => a.name);
}

function bigramSimilarity(aRaw: string, bRaw: string): number {
  const a = aRaw.toLowerCase().replace(/[^a-z0-9]/g, '');
  const b = bRaw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) ?? 0) + 1);
  }
  let matches = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const c = counts.get(bg) ?? 0;
    if (c > 0) { counts.set(bg, c - 1); matches++; }
  }
  return (2 * matches) / (a.length - 1 + (b.length - 1));
}

function levenshteinSimilarity(aRaw: string, bRaw: string): number {
  const a = aRaw.toLowerCase().replace(/[^a-z0-9]/g, '');
  const b = bRaw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!a || !b) return 0;
  if (a === b) return 1;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = temp;
    }
  }
  return 1 - dp[b.length] / Math.max(a.length, b.length);
}

export function findBestFuzzyAppMatch(query: string, candidates: string[], minScore = 0.45): string | null {
  const qNorm = query.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!qNorm) return null;
  let bestName: string | null = null;
  let bestScore = 0;
  for (const name of candidates) {
    const cNorm = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!cNorm) continue;
    if (cNorm === qNorm) return name;
    const firstWord = name.split(/\s+/)[0] ?? '';
    const score = cNorm.includes(qNorm) || qNorm.includes(cNorm)
      ? Math.max(0.8, bigramSimilarity(qNorm, cNorm))
      : Math.max(
          bigramSimilarity(qNorm, cNorm),
          levenshteinSimilarity(qNorm, cNorm),
          firstWord ? levenshteinSimilarity(qNorm, firstWord) : 0,
          levenshteinSimilarity(qNorm, cNorm.slice(0, Math.min(cNorm.length, qNorm.length + 2))),
        );
    if (score > bestScore) { bestScore = score; bestName = name; }
  }
  return bestScore >= minScore ? bestName : null;
}
