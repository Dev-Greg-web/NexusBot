import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const demoDir = path.resolve(process.cwd(), 'data', 'demo');
const demoDb = path.join(demoDir, 'nexus-demo.db');
const demoMedia = path.join(demoDir, 'media');
const apiPort = process.env.NEXUS_DEMO_API_PORT || '8788';
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';

const children = [];
let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      try { child.kill('SIGTERM'); } catch { /* noop */ }
    }
  }
  setTimeout(() => process.exit(code), 300).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

async function ensureSeeded() {
  if (existsSync(demoDb)) return;
  console.log('[demo] Demo DB not found; running scripts/seed-demo.ts...');
  await new Promise((resolve, reject) => {
    const p = spawn(npxCmd, ['tsx', 'scripts/seed-demo.ts'], { stdio: 'inherit', shell: process.platform === 'win32' });
    p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`seed-demo exited with ${c}`))));
  });
}

async function main() {
  await ensureSeeded();
  const sharedEnv = {
    ...process.env,
    NEXUS_DEMO_MODE: 'true',
    NEXUS_DATA_DIR: demoDir,
    NEXUS_DB_PATH: demoDb,
    NEXUS_MEDIA_DIR: demoMedia,
    NEXUS_API_PORT: apiPort,
    VITE_API_TARGET: `http://127.0.0.1:${apiPort}`,
  };

  console.log(`[demo] Starting isolated backend on :${apiPort} (${demoDb})`);
  const server = spawn(npmCmd, ['run', 'dev:server'], { stdio: 'inherit', env: sharedEnv, shell: process.platform === 'win32' });
  const web = spawn(npmCmd, ['run', 'dev'], { stdio: 'inherit', env: sharedEnv, shell: process.platform === 'win32' });
  children.push(server, web);

  server.on('exit', (code) => { if (!shuttingDown && code) shutdown(code); });
  web.on('exit', (code) => { if (!shuttingDown && code) shutdown(code); });
}

main().catch((err) => {
  console.error('[demo] Failed:', err instanceof Error ? err.message : err);
  shutdown(1);
});
