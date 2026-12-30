import { spawn } from 'node:child_process';
import net from 'node:net';
import { pathToFileURL } from 'node:url';

const services = [
  { name: 'server', color: '\x1b[36m', script: 'dev:server' },
  { name: 'web', color: '\x1b[35m', script: 'dev' },
  { name: 'dock', color: '\x1b[32m', script: 'dev:dock' },
];

const reset = '\x1b[0m';
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const host = '127.0.0.1';
const apiPort = Number(process.env.NEXUS_API_PORT || 8787);
const webPort = 5173;
const ownedChildren = new Map();
let shuttingDown = false;

export function checkTcpPortOpen(port, targetHost = host, timeoutMs = 600) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host: targetHost });
    let settled = false;
    const finish = (open) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

export async function probeNexusBackend(port = apiPort, targetHost = host) {
  const open = await checkTcpPortOpen(port, targetHost);
  if (!open) return { state: 'free' };
  try {
    const res = await fetch(`http://${targetHost}:${port}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data?.service === 'nexus-local-proxy') return { state: 'reusable', service: data.service };
    }
    return { state: 'conflict', reason: `Port ${targetHost}:${port} responded with non-NEXUS service (HTTP ${res.status}).` };
  } catch (err) {
    return { state: 'conflict', reason: `Port ${targetHost}:${port} is occupied (${err instanceof Error ? err.message : 'unreachable'}).` };
  }
}

export async function probeViteFrontend(port = webPort, targetHost = host) {
  const candidates = targetHost === '127.0.0.1' ? ['127.0.0.1', '::1'] : [targetHost];
  for (const h of candidates) {
    const open = await checkTcpPortOpen(port, h);
    if (!open) continue;
    const urlHost = h.includes(':') ? `[${h}]` : h;
    try {
      const res = await fetch(`http://${urlHost}:${port}/`, {
        signal: AbortSignal.timeout(1500),
      });
      const text = await res.text().catch(() => '');
      if (res.ok && /@vite\/client|NEXUS|root/i.test(text)) {
        return { state: 'reusable', host: h };
      }
      return { state: 'conflict', reason: `Port ${urlHost}:${port} is occupied by a non-Vite/NEXUS service (HTTP ${res.status}).` };
    } catch (err) {
      return { state: 'conflict', reason: `Port ${urlHost}:${port} is occupied (${err instanceof Error ? err.message : 'unreachable'}).` };
    }
  }
  return { state: 'free' };
}

function prefixPipe(stream, label, color) {
  if (!stream) return;
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length > 0) process.stdout.write(`${color}[${label}]${reset} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer.trim().length > 0) {
      process.stdout.write(`${color}[${label}]${reset} ${buffer}\n`);
      buffer = '';
    }
  });
}

function waitForExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.killed) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    timer.unref?.();
    child.once('exit', () => { clearTimeout(timer); resolve(true); });
  });
}

function isProcessAlive(pid) {
  if (!pid || !Number.isInteger(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function forceKillTree(child) {
  if (!child || child.exitCode !== null || !isProcessAlive(child.pid)) return Promise.resolve();
  if (process.platform === 'win32' && child.pid) {
    return new Promise((resolve) => {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.on('error', () => resolve());
      killer.once('close', () => resolve());
    });
  }
  try { child.kill('SIGKILL'); } catch { /* already exited */ }
  return Promise.resolve();
}

async function stopService(name, graceMs = 2000) {
  const child = ownedChildren.get(name);
  if (!child || child.exitCode !== null || !isProcessAlive(child.pid)) return;
  try { child.kill('SIGTERM'); } catch { /* ignore */ }
  const exited = await waitForExit(child, graceMs);
  if (!exited) await forceKillTree(child);
}

async function stopAll(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  // Close only processes spawned by this dev-all instance.
  await Promise.all([stopService('dock', 1500), stopService('web', 1500)]);
  await stopService('server', 4000);
  process.exit(exitCode);
}

function spawnService(svc) {
  const child = process.platform === 'win32'
    ? spawn('cmd.exe', ['/d', '/s', '/c', `${npmCmd} run ${svc.script}`], { stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(npmCmd, ['run', svc.script], { stdio: ['ignore', 'pipe', 'pipe'] });
  ownedChildren.set(svc.name, child);
  prefixPipe(child.stdout, svc.name, svc.color);
  prefixPipe(child.stderr, svc.name, svc.color);
  child.on('error', (err) => {
    process.stdout.write(`${svc.color}[${svc.name}]${reset} spawn error: ${err.message}\n`);
  });
  child.on('exit', (code) => {
    ownedChildren.delete(svc.name);
    if (!shuttingDown && code && code !== 0) {
      process.stdout.write(`${svc.color}[${svc.name}]${reset} exited with code ${code}\n`);
    }
  });
  return child;
}

async function waitForServerHealth(url, maxWaitMs = 15000) {
  const deadline = Date.now() + maxWaitMs;
  while (!shuttingDown && Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (res.ok) return true;
    } catch { /* server not ready yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function main() {
  const serverSvc = services.find((s) => s.name === 'server');
  const webSvc = services.find((s) => s.name === 'web');
  const dockSvc = services.find((s) => s.name === 'dock');

  const [backendProbe, frontendProbe] = await Promise.all([
    probeNexusBackend(apiPort, host),
    probeViteFrontend(webPort, host),
  ]);

  if (backendProbe.state === 'conflict') {
    process.stderr.write(`${serverSvc.color}[server]${reset} PORT CONFLICT: ${backendProbe.reason} Refusing to start duplicate backend or kill existing process.\n`);
    process.exit(1);
  }
  if (frontendProbe.state === 'conflict') {
    process.stderr.write(`${webSvc.color}[web]${reset} PORT CONFLICT: ${frontendProbe.reason} Refusing to start duplicate Vite or change port.\n`);
    process.exit(1);
  }

  if (backendProbe.state === 'reusable') {
    process.stdout.write(`${serverSvc.color}[server]${reset} Reusing already running NEXUS backend on http://${host}:${apiPort}\n`);
  } else if (serverSvc) {
    spawnService(serverSvc);
  }

  if (frontendProbe.state === 'reusable') {
    process.stdout.write(`${webSvc.color}[web]${reset} Reusing already running Vite frontend on http://${host}:${webPort}\n`);
  } else if (webSvc) {
    spawnService(webSvc);
  }

  if (dockSvc) {
    const healthy = backendProbe.state === 'reusable'
      ? true
      : await waitForServerHealth(`http://${host}:${apiPort}/api/health`);
    if (!shuttingDown) {
      if (healthy) spawnService(dockSvc);
      else process.stdout.write(`${dockSvc.color}[dock]${reset} Backend did not become healthy on port ${apiPort}; skipping Dock launch.\n`);
    }
  }
}

const isEntrypoint = Boolean(process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url);
if (isEntrypoint) {
  process.on('SIGINT', () => { void stopAll(0); });
  process.on('SIGTERM', () => { void stopAll(0); });
  main().catch((err) => {
    process.stderr.write(`[dev-all] Fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`);
    void stopAll(1);
  });
}
