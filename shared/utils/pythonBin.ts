import { execFileSync } from 'node:child_process';

let cachedPythonBin: string | null = null;

/**
 * Resolves the available Python executable (prefers `python` on Windows and `python3` on Linux/macOS).
 * Cached after first successful probe; falls back cleanly to platform default.
 */
export function resolvePythonBin(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.NEXUS_PYTHON_BIN?.trim();
  if (override) return override;
  if (cachedPythonBin) return cachedPythonBin;

  const candidates = process.platform === 'win32'
    ? ['python', 'py', 'python3']
    : ['python3', 'python'];

  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore', timeout: 3000, windowsHide: true });
      cachedPythonBin = bin;
      return bin;
    } catch {
      // try next candidate
    }
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

export function _resetPythonBinCacheForTest(): void {
  cachedPythonBin = null;
}
