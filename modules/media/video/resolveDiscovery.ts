import { execFile, execFileSync } from 'node:child_process';
import { buildSanitizedProcessEnv } from '../../../shared/security/processEnv.ts';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface VideoEnvironmentInfo {
  pythonPath: string | null;
  ffmpegPath: string | null;
  ffprobePath: string | null;
  resolveExePath: string | null;
  resolveScriptApiDir: string | null;
  resolveScriptModulePath: string | null;
  resolveScriptLibPath: string | null;
  resolveInstalled: boolean;
  scriptingAvailable: boolean;
  mediaToolsAvailable: boolean;
}

export interface ResolveLiveProbe {
  connected: boolean;
  running?: boolean;
  productName: string | null;
  version: string | null;
  currentProject: string | null;
  error?: string;
}

export function isResolveProcessRunning(): boolean {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq Resolve.exe', '/NH'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 4000,
        windowsHide: true,
      });
      return /Resolve\.exe/i.test(out);
    }
    execFileSync('pgrep', ['-x', 'resolve'], { stdio: 'ignore', timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

export function getInstalledResolveVersion(resolveExePath: string | null): string | null {
  if (!resolveExePath || !existsSync(resolveExePath) || process.platform !== 'win32') return null;
  try {
    const escaped = resolveExePath.replace(/'/g, "''");
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `(Get-Item -LiteralPath '${escaped}').VersionInfo.ProductVersion`],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 4000, windowsHide: true },
    ).trim();
    return out || null;
  } catch {
    return null;
  }
}

function findOnPath(commands: string[]): string | null {
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  for (const cmd of commands) {
    try {
      const out = execFileSync(finder, [cmd], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 3000,
      });
      const first = out.split(/\r?\n/).map((l) => l.trim()).find((l) => l && existsSync(l));
      if (first) return first;
    } catch {
      // try next candidate
    }
  }
  return null;
}

function firstExisting(candidates: Array<string | undefined>): string | null {
  for (const c of candidates) {
    if (c && c.trim() && existsSync(c)) return c;
  }
  return null;
}

export function discoverVideoEnvironment(): VideoEnvironmentInfo {
  const pythonPath = findOnPath(process.platform === 'win32' ? ['python', 'python3', 'py'] : ['python3', 'python']);
  const ffmpegPath = findOnPath(['ffmpeg']);
  const ffprobePath = findOnPath(['ffprobe']);

  const programFiles = process.env.PROGRAMFILES ?? '';
  const programData = process.env.PROGRAMDATA ?? '';
  const appData = process.env.APPDATA ?? '';

  const resolveExePath = firstExisting([
    process.env.DAVINCI_RESOLVE_EXE,
    programFiles ? path.join(programFiles, 'Blackmagic Design', 'DaVinci Resolve', 'Resolve.exe') : undefined,
    '/Applications/DaVinci Resolve/DaVinci Resolve.app/Contents/MacOS/Resolve',
    '/opt/resolve/bin/resolve',
  ]);

  const resolveScriptApiDir = firstExisting([
    process.env.RESOLVE_SCRIPT_API,
    programData ? path.join(programData, 'Blackmagic Design', 'DaVinci Resolve', 'Support', 'Developer', 'Scripting') : undefined,
    appData ? path.join(appData, 'Blackmagic Design', 'DaVinci Resolve', 'Support', 'Developer', 'Scripting') : undefined,
    '/Library/Application Support/Blackmagic Design/DaVinci Resolve/Developer/Scripting',
    '/opt/resolve/Developer/Scripting',
  ]);

  const resolveScriptModulePath = resolveScriptApiDir
    ? firstExisting([path.join(resolveScriptApiDir, 'Modules', 'DaVinciResolveScript.py')])
    : null;

  const resolveScriptLibPath = firstExisting([
    process.env.RESOLVE_SCRIPT_LIB,
    programFiles ? path.join(programFiles, 'Blackmagic Design', 'DaVinci Resolve', 'fusionscript.dll') : undefined,
    '/Applications/DaVinci Resolve/DaVinci Resolve.app/Contents/Libraries/Fusion/fusionscript.so',
    '/opt/resolve/libs/Fusion/fusionscript.so',
  ]);

  return {
    pythonPath,
    ffmpegPath,
    ffprobePath,
    resolveExePath,
    resolveScriptApiDir,
    resolveScriptModulePath,
    resolveScriptLibPath,
    resolveInstalled: Boolean(resolveExePath),
    scriptingAvailable: Boolean(pythonPath && resolveScriptModulePath),
    mediaToolsAvailable: Boolean(ffmpegPath && ffprobePath),
  };
}

export function buildResolvePythonEnv(envInfo: VideoEnvironmentInfo): NodeJS.ProcessEnv {
  const modulesDir = envInfo.resolveScriptApiDir ? path.join(envInfo.resolveScriptApiDir, 'Modules') : '';
  const currentPyPath = process.env.PYTHONPATH ?? '';
  return buildSanitizedProcessEnv({
    ...(envInfo.resolveScriptApiDir ? { RESOLVE_SCRIPT_API: envInfo.resolveScriptApiDir } : {}),
    ...(envInfo.resolveScriptLibPath ? { RESOLVE_SCRIPT_LIB: envInfo.resolveScriptLibPath } : {}),
    ...(modulesDir
      ? { PYTHONPATH: currentPyPath ? `${modulesDir}${path.delimiter}${currentPyPath}` : modulesDir }
      : {}),
  });
}

export async function probeLiveResolveConnection(signal?: AbortSignal): Promise<ResolveLiveProbe> {
  const envInfo = discoverVideoEnvironment();
  if (!envInfo.resolveInstalled) {
    return {
      connected: false,
      running: false,
      productName: null,
      version: null,
      currentProject: null,
      error: 'DaVinci Resolve is not installed.',
    };
  }
  const installedVersion = getInstalledResolveVersion(envInfo.resolveExePath);
  if (!isResolveProcessRunning()) {
    return {
      connected: false,
      running: false,
      productName: 'DaVinci Resolve',
      version: installedVersion,
      currentProject: null,
      error: 'DaVinci Resolve is installed but not currently running. Launch Resolve and enable External Scripting in Preferences to connect.',
    };
  }
  if (!envInfo.pythonPath || !envInfo.resolveScriptModulePath) {
    return {
      connected: false,
      running: true,
      productName: 'DaVinci Resolve',
      version: installedVersion,
      currentProject: null,
      error: !envInfo.pythonPath
        ? 'Python not found on PATH.'
        : 'DaVinciResolveScript.py module not found.',
    };
  }
  const script = [
    'import json, sys',
    'try:',
    '    import DaVinciResolveScript as dvr',
    '    r = dvr.scriptapp("Resolve")',
    '    if not r:',
    '        print(json.dumps({"connected": False, "error": "DaVinci Resolve is running, but external scripting is disabled or unavailable (note: Free edition limits external scripting)."}))',
    '        sys.exit(0)',
    '    pm = r.GetProjectManager()',
    '    proj = pm.GetCurrentProject() if pm else None',
    '    print(json.dumps({"connected": True, "productName": r.GetProductName(), "version": r.GetVersionString(), "currentProject": proj.GetName() if proj else None}))',
    'except Exception as e:',
    '    print(json.dumps({"connected": False, "error": str(e)}))',
  ].join('\n');

  try {
    const { stdout } = await execFileAsync(envInfo.pythonPath, ['-c', script], {
      env: buildResolvePythonEnv(envInfo),
      timeout: 5000,
      windowsHide: true,
      signal,
    });
    const parsed = JSON.parse(stdout.trim()) as ResolveLiveProbe;
    return {
      connected: Boolean(parsed.connected),
      running: true,
      productName: parsed.productName ?? 'DaVinci Resolve',
      version: parsed.version ?? installedVersion,
      currentProject: parsed.currentProject ?? null,
      error: parsed.error,
    };
  } catch (err) {
    const code = (err as { code?: unknown })?.code;
    const detail = code !== undefined ? `exit code ${String(code)}` : 'scripting bridge error';
    return {
      connected: false,
      running: true,
      productName: 'DaVinci Resolve',
      version: installedVersion,
      currentProject: null,
      error: `DaVinci Resolve Python scripting probe failed (${detail}). Verify External Scripting settings and Resolve edition.`,
    };
  }
}
