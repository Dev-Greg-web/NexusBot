import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const startedAt = Date.now();
const ROOT = process.cwd();
const SCAN_DIRS = ['apps', 'modules', 'shared'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-server', 'release', '.git', '__tests__']);
const CODE_EXT_RE = /\.(ts|tsx|js|cjs)$/i;
const TEST_FILE_RE = /\.(test|spec)\.(ts|tsx|js|cjs)$/i;
const MAX_LINES = 300;
const STRICT = process.argv.includes('--strict');

const RAW_FETCH_API_RE = /\bfetch\s*\(\s*['"`]\/api\//g;
const FRONTEND_MODULES_IMPORT_RE = /^(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](?:\.\.\/)+modules\//gm;
const HARDCODED_PATH_RE = /(?:[A-Za-z]:\\\\Users\\\\|[A-Za-z]:\/Users\/|[A-Za-z]:\\\\FullStackRoad\\\\|[A-Za-z]:\/FullStackRoad\/)/g;
const REL_IMPORT_RE = /^(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?['"](\.[^'"]+)['"]/gm;
const KNOWN_NON_TS_EXT_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs|json|css|svg|png|jpg|jpeg|webp|wasm)$/i;

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    const full = path.join(dir, name);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      walk(full, out);
    } else if (CODE_EXT_RE.test(name) && !TEST_FILE_RE.test(name)) {
      out.push(full);
    }
  }
  return out;
}

function rel(filePath) {
  return path.relative(ROOT, filePath).replace(/\\/g, '/');
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

const files = SCAN_DIRS.flatMap((d) => walk(path.join(ROOT, d)));
const overLimit = [];
const errors = [];
const warnings = [];

for (const file of files) {
  const r = rel(file);
  const content = readFileSync(file, 'utf8');
  const lines = content.split(/\r?\n/).length;

  if (lines > MAX_LINES) {
    overLimit.push({ file: r, lines });
  }

  const isFrontendSrc = r.startsWith('apps/frontend/src/');
  const isApiClient = r === 'apps/frontend/src/utils/apiClient.ts';
  const isBackendEsm =
    r.startsWith('apps/backend/') || r.startsWith('modules/') || r.startsWith('shared/');

  if (isFrontendSrc && !isApiClient) {
    RAW_FETCH_API_RE.lastIndex = 0;
    let m;
    while ((m = RAW_FETCH_API_RE.exec(content)) !== null) {
      errors.push(`[raw-fetch] ${r}:${lineNumberAt(content, m.index)} — użyj apiFetch / *Api.ts zamiast fetch('/api/...')`);
    }
  }

  if (isFrontendSrc) {
    FRONTEND_MODULES_IMPORT_RE.lastIndex = 0;
    let m;
    while ((m = FRONTEND_MODULES_IMPORT_RE.exec(content)) !== null) {
      errors.push(`[boundary] ${r}:${lineNumberAt(content, m.index)} — zakazany import z modules/ w apps/frontend/src`);
    }
  }

  HARDCODED_PATH_RE.lastIndex = 0;
  let hp;
  while ((hp = HARDCODED_PATH_RE.exec(content)) !== null) {
    warnings.push(`[hardcoded-path] ${r}:${lineNumberAt(content, hp.index)} — wykryto sztywną ścieżkę lokalną`);
  }

  if (isBackendEsm && file.endsWith('.ts') && !file.endsWith('.d.ts')) {
    REL_IMPORT_RE.lastIndex = 0;
    let im;
    while ((im = REL_IMPORT_RE.exec(content)) !== null) {
      const spec = im[1];
      if (!KNOWN_NON_TS_EXT_RE.test(spec)) {
        errors.push(`[esm-ext] ${r}:${lineNumberAt(content, im.index)} — brak rozszerzenia .ts w imporcie "${spec}"`);
      }
    }
  }
}

overLimit.sort((a, b) => b.lines - a.lines);

const elapsedMs = Date.now() - startedAt;
console.log(`check:arch — przeskanowano ${files.length} plików w ${elapsedMs} ms`);

if (overLimit.length > 0) {
  console.log(`\nPliki > ${MAX_LINES} linii (${overLimit.length}${STRICT ? ', tryb --strict = BŁĄD' : ', ostrzeżenie dla legacy'}):`);
  for (const item of overLimit.slice(0, 20)) {
    console.log(`  - ${item.lines}L  ${item.file}`);
  }
  if (overLimit.length > 20) {
    console.log(`  ... oraz ${overLimit.length - 20} więcej.`);
  }
}

if (warnings.length > 0) {
  console.log(`\nOstrzeżenia (${warnings.length}):`);
  for (const w of warnings.slice(0, 15)) console.log(`  ! ${w}`);
  if (warnings.length > 15) console.log(`  ... oraz ${warnings.length - 15} więcej.`);
}

if (errors.length > 0) {
  console.error(`\nBłędy architektury (${errors.length}):`);
  for (const e of errors.slice(0, 30)) console.error(`  ✗ ${e}`);
  if (errors.length > 30) console.error(`  ... oraz ${errors.length - 30} więcej.`);
  process.exit(1);
}

if (STRICT && overLimit.length > 0) {
  console.error(`\nTryb --strict: znaleziono ${overLimit.length} plików > ${MAX_LINES} linii.`);
  process.exit(1);
}

console.log('\nOK — zero błędów granic warstw, surowych fetch("/api/...") i brakujących rozszerzeń .ts.');
