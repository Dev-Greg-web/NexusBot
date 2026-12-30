import fs from 'node:fs';
import path from 'node:path';

export interface IndexedSymbol {
  name: string;
  kind: 'function' | 'class' | 'interface' | 'type' | 'export' | 'import';
  filePath: string;
  line: number;
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'data',
  'coverage',
  '.nexus',
]);

const SUPPORTED_EXTS = new Set(['.ts', '.tsx', '.js', '.py']);

const TS_JS_PATTERNS: Array<{ kind: IndexedSymbol['kind']; regex: RegExp }> = [
  { kind: 'class', regex: /^\s*(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/ },
  { kind: 'interface', regex: /^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/ },
  { kind: 'type', regex: /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*=/ },
  { kind: 'function', regex: /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s+([A-Za-z_$][\w$]*)/ },
  { kind: 'export', regex: /^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/ },
  { kind: 'import', regex: /^\s*import\s+.*?\s+from\s+['"]([^'"]+)['"]/ },
];

const PY_PATTERNS: Array<{ kind: IndexedSymbol['kind']; regex: RegExp }> = [
  { kind: 'class', regex: /^\s*class\s+([A-Za-z_]\w*)/ },
  { kind: 'function', regex: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/ },
  { kind: 'import', regex: /^\s*(?:from\s+([A-Za-z_][\w.]*)\s+import|import\s+([A-Za-z_][\w.]*))/ },
];

function walkFiles(dir: string, out: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walkFiles(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (SUPPORTED_EXTS.has(ext)) {
        out.push(path.join(dir, entry.name));
      }
    }
  }
}

export function indexWorkspaceSymbols(workspaceDir: string): IndexedSymbol[] {
  const root = path.resolve(workspaceDir);
  const files: string[] = [];
  walkFiles(root, files);

  const symbols: IndexedSymbol[] = [];
  for (const filePath of files) {
    let content: string;
    try {
      content = fs.readFileSync(filePath, 'utf8');
    } catch {
      continue;
    }
    const ext = path.extname(filePath).toLowerCase();
    const patterns = ext === '.py' ? PY_PATTERNS : TS_JS_PATTERNS;
    const lines = content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const { kind, regex } of patterns) {
        const match = regex.exec(line);
        if (!match) continue;
        const name = match[1] || match[2];
        if (!name) continue;
        symbols.push({ name, kind, filePath, line: i + 1 });
        break;
      }
    }
  }
  return symbols;
}

export function searchWorkspaceSymbols(
  workspaceDir: string,
  query: string,
): Array<{ name: string; kind: string; filePath: string; line: number }> {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return [];
  const symbols = indexWorkspaceSymbols(workspaceDir);
  return symbols
    .filter((s) => s.name.toLowerCase().includes(normalizedQuery))
    .map((s) => ({ name: s.name, kind: s.kind, filePath: s.filePath, line: s.line }));
}
