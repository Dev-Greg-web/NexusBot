import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const isFull = process.argv.includes('--full');
const results = [];

function runStep(name, fn) {
  const started = Date.now();
  try {
    const detail = fn();
    results.push({ name, ok: true, ms: Date.now() - started, detail: detail || '' });
  } catch (err) {
    results.push({
      name,
      ok: false,
      ms: Date.now() - started,
      detail: err instanceof Error ? err.message.slice(0, 140) : String(err).slice(0, 140),
    });
  }
}

function runNpmScript(script) {
  const isWin = process.platform === 'win32';
  const res = spawnSync(isWin ? 'npm.cmd' : 'npm', ['run', script], {
    stdio: 'inherit',
    shell: isWin,
  });
  if (res.status !== 0) {
    throw new Error(`npm run ${script} exited with code ${res.status ?? 'unknown'}`);
  }
  return 'exit 0';
}

function walkFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, exts, out);
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

runStep('typecheck:server', () => runNpmScript('typecheck:server'));
runStep('build (tsc -b && vite build)', () => runNpmScript('build'));
runStep(isFull ? 'test:all' : 'test:fast', () => runNpmScript(isFull ? 'test:all' : 'test:fast'));

runStep('No raw fetch(/api/ outside apiClient', () => {
  const srcDir = path.resolve(process.cwd(), 'apps', 'frontend', 'src');
  const files = walkFiles(srcDir, ['.ts', '.tsx', '.js', '.jsx']);
  const hits = [];
  const rawFetchRe = /\bfetch\s*\(\s*['"`]\/api\//;
  for (const file of files) {
    const base = path.basename(file);
    if (base === 'apiClient.ts' || file.includes(`${path.sep}__tests__${path.sep}`)) continue;
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (rawFetchRe.test(line)) {
        hits.push(`${path.relative(process.cwd(), file)}:${idx + 1}`);
      }
    });
  }
  if (hits.length > 0) {
    throw new Error(`Found ${hits.length} raw fetch('/api/ call(s): ${hits.slice(0, 4).join(', ')}`);
  }
  return `${files.length} files clean`;
});

runStep('document_engine.py PDF smoke', () => {
  const scriptPath = path.resolve(process.cwd(), 'scripts', 'document_engine.py');
  if (!fs.existsSync(scriptPath)) throw new Error('scripts/document_engine.py not found');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-release-pdf-'));
  const pdfPath = path.join(tmpDir, 'smoke.pdf');
  const specPath = path.join(tmpDir, 'spec.json');
  try {
    fs.writeFileSync(
      specPath,
      JSON.stringify({
        path: pdfPath,
        format: 'pdf',
        overwrite: true,
        title: 'Nexus Release Smoke Test',
        theme: 'executive_navy',
        cover: { enabled: true, subtitle: 'Release Gate Smoke', date: '2026-12-28' },
        paragraphs: ['Automatyczna weryfikacja generowania PDF z polskimi znakami: ąćęłńóśźż.'],
      }),
      'utf8',
    );
    execFileSync('python', [scriptPath, 'create', '--spec', specPath], {
      timeout: 30_000,
      stdio: 'pipe',
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
    if (!fs.existsSync(pdfPath)) throw new Error('smoke.pdf was not created');
    const header = fs.readFileSync(pdfPath).subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') throw new Error(`Invalid PDF header: ${JSON.stringify(header)}`);
    return `${fs.statSync(pdfPath).size} B (%PDF-)`;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

runStep('presentation_engine.py PPTX smoke', () => {
  const scriptPath = path.resolve(process.cwd(), 'scripts', 'presentation_engine.py');
  if (!fs.existsSync(scriptPath)) throw new Error('scripts/presentation_engine.py not found');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-release-pptx-'));
  const pptxPath = path.join(tmpDir, 'smoke.pptx');
  const specPath = path.join(tmpDir, 'spec.json');
  try {
    fs.writeFileSync(
      specPath,
      JSON.stringify({
        title: 'Nexus Release Smoke PPTX',
        theme: 'executive_navy',
        effects: { enabled: false, transition: 'none' },
        plan: { topic: 'Release verification', coreThesis: 'Smoke check for PPTX build and inspect.' },
        slides: [
          { layout: 'hero', title: 'Smoke Test ygpj', subtitle: 'Weryfikacja silnika prezentacji', badges: ['OK'] },
          { layout: 'split', title: 'Dwa panele', leftTitle: 'Lewy', leftBullets: ['Kontrast'], rightTitle: 'Prawy', rightBullets: ['OOXML'] },
        ],
      }),
      'utf8',
    );
    const pyEnv = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
    execFileSync('python', [scriptPath, 'build', '--spec', specPath, '--output', pptxPath], {
      timeout: 30_000,
      stdio: 'pipe',
      windowsHide: true,
      env: pyEnv,
    });
    if (!fs.existsSync(pptxPath)) throw new Error('smoke.pptx was not created');
    const inspectOut = execFileSync('python', [scriptPath, 'inspect', '--file', pptxPath], {
      timeout: 30_000,
      encoding: 'utf8',
      windowsHide: true,
      env: pyEnv,
    }).trim();
    const parsed = JSON.parse(inspectOut);
    if (!parsed.valid) {
      throw new Error(`PPTX inspect failed: ${JSON.stringify(parsed.issues?.slice(0, 2) || parsed)}`);
    }
    return `${fs.statSync(pptxPath).size} B (${parsed.slideCount} slides, valid)`;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

runStep('ARCHITECTURE.md import integrity', () => {
  const roots = ['apps/backend', 'modules', 'shared'].map((p) => path.resolve(process.cwd(), p));
  const files = roots.flatMap((r) => walkFiles(r, ['.ts', '.tsx']));
  const importRe = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]/g;
  const broken = [];
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    const dir = path.dirname(file);
    let m;
    while ((m = importRe.exec(src)) !== null) {
      const spec = m[1].split('?')[0];
      const base = path.resolve(dir, spec);
      const candidates = [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}.js`,
        `${base}.mjs`,
        path.join(base, 'index.ts'),
        path.join(base, 'index.tsx'),
        base.replace(/\.js$/, '.ts'),
      ];
      if (!candidates.some((c) => fs.existsSync(c))) {
        broken.push(`${path.relative(process.cwd(), file)} -> ${spec}`);
      }
    }
  }
  if (broken.length > 0) {
    throw new Error(`${broken.length} broken relative import(s): ${broken.slice(0, 3).join('; ')}`);
  }
  return `${files.length} files, 0 broken imports`;
});

console.log('\n==================== NEXUS RELEASE VERIFICATION ====================');
console.log(`${'CHECK'.padEnd(38)} ${'STATUS'.padEnd(8)} ${'TIME'.padEnd(8)} DETAIL`);
console.log('-'.repeat(80));
for (const r of results) {
  const status = r.ok ? 'PASS' : 'FAIL';
  const time = `${(r.ms / 1000).toFixed(1)}s`;
  console.log(`${r.name.padEnd(38)} ${status.padEnd(8)} ${time.padEnd(8)} ${r.detail}`);
}
console.log('='.repeat(80));

process.exit(results.some((r) => !r.ok) ? 1 : 0);
