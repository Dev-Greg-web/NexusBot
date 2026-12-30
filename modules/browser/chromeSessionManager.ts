import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { ChromeCdpClient, ChromeCdpError, type CdpTargetInfo } from './chromeCdpClient.ts';
import { ChromeTabRegistry, type TrackedTab } from './chromeTabRegistry.ts';

export type ChromeSessionState = 'stopped' | 'starting' | 'connected' | 'lock_conflict' | 'crashed' | 'error';

export interface ChromeSessionMetadata {
  pid: number | null;
  port: number;
  userDataDir: string;
  executablePath?: string;
  startedAt: string;
  state: ChromeSessionState;
  lastError?: string;
  recoveryUrls?: string[];
}

export interface ChromeSessionStatus {
  state: ChromeSessionState;
  connected: boolean;
  port: number;
  userDataDir: string;
  pid: number | null;
  browserVersion?: string;
  tabCount: number;
  tabs: TrackedTab[];
  lastError?: string;
  lockConflict: boolean;
}

export interface ChromeSessionDeps {
  cdp?: ChromeCdpClient;
  registry?: ChromeTabRegistry;
  findExecutable?: () => string | null;
  launchProcess?: (exe: string, args: string[]) => { pid?: number; unref?: () => void };
  isPidAlive?: (pid: number) => boolean;
  metadataPath?: string;
  defaultProfileDir?: string;
  defaultPort?: number;
}

const DEFAULT_CDP_PORT = Number(process.env.NEXUS_CHROME_DEBUG_PORT) || 9229;
const DEFAULT_PROFILE_DIR = process.env.NEXUS_CHROME_PROFILE_DIR
  ? resolve(process.env.NEXUS_CHROME_PROFILE_DIR)
  : resolve(process.cwd(), 'data', 'NexusChromeProfile');
const DEFAULT_META_PATH = resolve(process.cwd(), 'data', 'nexus-chrome-session.json');

export function findChromeExecutable(): string | null {
  const envExe = process.env.NEXUS_CHROME_EXE?.trim();
  if (envExe && existsSync(envExe)) return envExe;

  const candidates: string[] = [];
  if (process.platform === 'win32') {
    const pf = process.env['PROGRAMFILES'] ?? 'C:\\Program Files';
    const pf86 = process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)';
    const local = process.env.LOCALAPPDATA ?? '';
    candidates.push(
      join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      local ? join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    );
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge');
  }
  return candidates.find((p) => p && existsSync(p)) ?? null;
}

function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export class ChromeSessionManager {
  readonly cdp: ChromeCdpClient;
  readonly registry: ChromeTabRegistry;
  private readonly findExe: () => string | null;
  private readonly launchProc: (exe: string, args: string[]) => { pid?: number; unref?: () => void };
  private readonly isPidAlive: (pid: number) => boolean;
  private readonly metadataPath: string;
  private port: number;
  private userDataDir: string;
  private pid: number | null = null;
  private state: ChromeSessionState = 'stopped';
  private browserVersion?: string;
  private lastError?: string;
  private startingPromise: Promise<ChromeSessionStatus> | null = null;

  constructor(deps: ChromeSessionDeps = {}) {
    this.cdp = deps.cdp ?? new ChromeCdpClient();
    this.registry = deps.registry ?? new ChromeTabRegistry();
    this.findExe = deps.findExecutable ?? findChromeExecutable;
    this.launchProc = deps.launchProcess ?? ((exe, args) => {
      const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
      return { pid: child.pid, unref: () => child.unref() };
    });
    this.isPidAlive = deps.isPidAlive ?? defaultIsPidAlive;
    this.metadataPath = deps.metadataPath ?? DEFAULT_META_PATH;
    this.port = deps.defaultPort ?? DEFAULT_CDP_PORT;
    this.userDataDir = deps.defaultProfileDir ?? DEFAULT_PROFILE_DIR;
    this.loadMetadata();

    killSwitch.registerKillHook((reason) => {
      this.cdp.abortAll(reason || 'Emergency Stop activated');
    });
  }

  private loadMetadata(): void {
    try {
      if (!existsSync(this.metadataPath)) return;
      const raw = JSON.parse(readFileSync(this.metadataPath, 'utf8')) as Partial<ChromeSessionMetadata>;
      if (typeof raw.port === 'number' && raw.port >= 1024 && raw.port <= 65535) this.port = raw.port;
      if (typeof raw.userDataDir === 'string' && raw.userDataDir.trim()) this.userDataDir = resolve(raw.userDataDir);
      if (typeof raw.pid === 'number' && raw.pid > 0) this.pid = raw.pid;
    } catch {
      // ignore corrupted metadata
    }
  }

  private saveMetadata(executablePath?: string): void {
    try {
      mkdirSync(dirname(this.metadataPath), { recursive: true });
      const payload: ChromeSessionMetadata = {
        pid: this.pid,
        port: this.port,
        userDataDir: this.userDataDir,
        executablePath,
        startedAt: new Date().toISOString(),
        state: this.state,
        lastError: this.lastError,
        recoveryUrls: this.registry.getRecoveryUrls(),
      };
      writeFileSync(this.metadataPath, JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      // non-fatal metadata write
    }
  }

  private getLockFilePaths(): string[] {
    return [join(this.userDataDir, 'SingletonLock'), join(this.userDataDir, 'lockfile')];
  }

  private hasLockFile(): boolean {
    return this.getLockFilePaths().some((p) => existsSync(p));
  }

  private clearStaleLocks(): void {
    for (const p of this.getLockFilePaths()) {
      try {
        if (existsSync(p)) unlinkSync(p);
      } catch {
        // file may still be held by OS
      }
    }
  }

  getStatus(): ChromeSessionStatus {
    return {
      state: this.state,
      connected: this.state === 'connected',
      port: this.port,
      userDataDir: this.userDataDir,
      pid: this.pid,
      browserVersion: this.browserVersion,
      tabCount: this.registry.listTabs().length,
      tabs: this.registry.listTabs(),
      lastError: this.lastError,
      lockConflict: this.state === 'lock_conflict',
    };
  }

  getExpectedWindowHint(): { pid: number | null; title?: string } {
    const active = this.registry.listTabs()[0];
    return { pid: this.pid, title: active?.title || undefined };
  }

  async probe(): Promise<boolean> {
    try {
      const info = await this.cdp.getVersion(this.port, 2_000);
      this.browserVersion = info.Browser;
      const targets = await this.cdp.listTargets(this.port, 3_000);
      this.registry.syncWithTargets(targets);
      this.state = 'connected';
      this.lastError = undefined;
      return true;
    } catch {
      return false;
    }
  }

  async ensureConnected(opts?: { port?: number; profileDir?: string; startIfMissing?: boolean }): Promise<ChromeSessionStatus> {
    if (opts?.port && opts.port >= 1024 && opts.port <= 65535) this.port = opts.port;
    if (opts?.profileDir?.trim()) this.userDataDir = resolve(opts.profileDir.trim());

    if (await this.probe()) {
      this.saveMetadata();
      return this.getStatus();
    }

    if (opts?.startIfMissing === false) {
      this.state = this.pid && this.isPidAlive(this.pid) ? 'lock_conflict' : 'stopped';
      return this.getStatus();
    }

    if (this.startingPromise) return this.startingPromise;
    this.startingPromise = this.startOrRecover().finally(() => {
      this.startingPromise = null;
    });
    return this.startingPromise;
  }

  private async startOrRecover(): Promise<ChromeSessionStatus> {
    this.state = 'starting';
    this.lastError = undefined;
    mkdirSync(this.userDataDir, { recursive: true });

    const lockExists = this.hasLockFile();
    const pidAlive = this.pid !== null && this.isPidAlive(this.pid);
    if (lockExists && pidAlive) {
      this.state = 'lock_conflict';
      this.lastError = `Profile "${this.userDataDir}" is locked by running Chrome PID ${this.pid}, which is not exposing CDP on 127.0.0.1:${this.port}. Close that Chrome window or start it with the NEXUS profile launcher.`;
      this.saveMetadata();
      throw new ChromeCdpError('CHROME_PROFILE_LOCKED', this.lastError);
    }

    if (lockExists && !pidAlive) {
      this.clearStaleLocks();
    }

    const exe = this.findExe();
    if (!exe) {
      this.state = 'error';
      this.lastError = 'No Chrome or Edge executable found. Set NEXUS_CHROME_EXE or install Google Chrome.';
      this.saveMetadata();
      throw new ChromeCdpError('CHROME_NOT_FOUND', this.lastError);
    }

    const recoveryUrls = this.registry.getRecoveryUrls();
    const args = [
      `--user-data-dir=${this.userDataDir}`,
      `--remote-debugging-port=${this.port}`,
      '--remote-debugging-address=127.0.0.1',
      '--no-first-run',
      '--no-default-browser-check',
      ...recoveryUrls.slice(0, 5),
    ];

    const proc = this.launchProc(exe, args);
    this.pid = typeof proc.pid === 'number' ? proc.pid : null;
    proc.unref?.();
    this.saveMetadata(exe);

    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      if (await this.probe()) {
        this.saveMetadata(exe);
        return this.getStatus();
      }
      await new Promise((r) => setTimeout(r, 300));
    }

    this.state = 'crashed';
    this.lastError = `Chrome launched (PID ${this.pid ?? 'unknown'}) but CDP did not respond on 127.0.0.1:${this.port} within 15s.`;
    this.saveMetadata(exe);
    throw new ChromeCdpError('CHROME_CDP_DISCONNECTED', this.lastError);
  }

  async openOrFocusUrl(url: string, opts?: { taskId?: string; appKey?: string; pinned?: boolean }): Promise<{ target: CdpTargetInfo; reused: boolean }> {
    await this.ensureConnected({ startIfMissing: true });
    const targets = await this.cdp.listTargets(this.port);
    this.registry.syncWithTargets(targets);

    let existingTab = opts?.appKey ? this.registry.findByAppKey(opts.appKey) : undefined;
    if (!existingTab) {
      try {
        const origin = new URL(url).origin;
        existingTab = this.registry.findByUrlPrefix(origin);
      } catch {
        // ignore invalid URL
      }
    }

    if (existingTab) {
      const target = targets.find((t) => t.id === existingTab!.targetId);
      if (target) {
        await this.cdp.activateTarget(this.port, target.id);
        this.registry.registerTab({
          targetId: target.id,
          url: target.url,
          title: target.title,
          taskId: opts?.taskId,
          appKey: opts?.appKey,
          pinned: opts?.pinned ?? Boolean(opts?.appKey),
        });
        return { target, reused: true };
      }
    }

    const created = await this.cdp.createTarget(this.port, url);
    await this.cdp.activateTarget(this.port, created.id);
    this.registry.registerTab({
      targetId: created.id,
      url: created.url || url,
      title: created.title,
      taskId: opts?.taskId,
      appKey: opts?.appKey,
      pinned: opts?.pinned ?? Boolean(opts?.appKey),
    });
    this.saveMetadata();
    return { target: created, reused: false };
  }

  async reconnect(): Promise<ChromeSessionStatus> {
    this.cdp.abortAll('Reconnecting CDP session');
    return this.ensureConnected({ startIfMissing: true });
  }
}

export const chromeSessionManager = new ChromeSessionManager();
