'use strict';

const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs');

function probePort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '127.0.0.1');
  });
}

async function pickFreePort(preferred = 8787) {
  if (await probePort(preferred)) return preferred;
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 8790;
      srv.close(() => resolve(port));
    });
  });
}

function waitForHealth(port, timeoutMs = 20000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (Date.now() - started > timeoutMs) {
        return reject(new Error(`Backend did not become healthy on port ${port} within ${timeoutMs}ms.`));
      }
      const req = http.get(`http://127.0.0.1:${port}/api/health`, { timeout: 1500 }, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve(true);
        setTimeout(tick, 350);
      });
      req.on('error', () => setTimeout(tick, 350));
      req.on('timeout', () => { req.destroy(); setTimeout(tick, 350); });
    };
    tick();
  });
}

function resolveServerEntry(appRoot) {
  const candidate = path.join(appRoot, 'dist-server', 'index.mjs');
  if (fs.existsSync(candidate)) return candidate;
  throw new Error(`Bundled backend not found at ${candidate}. Run npm run build:server first.`);
}

async function startBundledBackend(opts) {
  const { appRoot, userDataDir, preferredPort = 8787 } = opts;
  const port = await pickFreePort(preferredPort);
  const dataDir = path.join(userDataDir, 'data');
  const mediaDir = path.join(dataDir, 'media');
  const tokenPath = path.join(dataDir, 'companion.token');
  fs.mkdirSync(mediaDir, { recursive: true });

  const serverEntry = resolveServerEntry(appRoot);
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NEXUS_SERVE_STATIC: '1',
    NEXUS_RUNTIME_MODE: 'local',
    NEXUS_API_PORT: String(port),
    PORT: String(port),
    NEXUS_DATA_DIR: dataDir,
    NEXUS_DB_PATH: path.join(dataDir, 'nexus.db'),
    NEXUS_MEDIA_DIR: mediaDir,
    NEXUS_COMPANION_TOKEN_PATH: tokenPath,
  };

  const child = spawn(process.execPath, [serverEntry], {
    cwd: appRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  child.stdout?.on('data', (d) => process.stdout.write(`[nexus-backend] ${d}`));
  child.stderr?.on('data', (d) => process.stderr.write(`[nexus-backend] ${d}`));

  const stop = () => {
    if (!child || child.killed || child.exitCode !== null) return;
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } else {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
    }
  };

  await waitForHealth(port);
  return { port, child, stop, tokenPath, url: `http://127.0.0.1:${port}` };
}

module.exports = { startBundledBackend, pickFreePort, waitForHealth };
