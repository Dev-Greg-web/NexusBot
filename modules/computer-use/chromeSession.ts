import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const CHROME_PROFILE_DIR = path.resolve(process.cwd(), 'data', 'NexusChromeProfile');
export const CHROME_CDP_PORT = 9229;
export const CHROME_CDP_URL = `http://127.0.0.1:${CHROME_CDP_PORT}`;

const CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
];

export function findChromeBinary(): string | null {
  for (const p of CHROME_PATHS) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

export function ensureChromeProfileDir(): string {
  if (!fs.existsSync(CHROME_PROFILE_DIR)) {
    fs.mkdirSync(CHROME_PROFILE_DIR, { recursive: true });
  }
  return CHROME_PROFILE_DIR;
}

export function openChromeSession(url?: string): { ok: boolean; profileDir: string; cdpUrl: string; error?: string } {
  const profileDir = ensureChromeProfileDir();
  const chrome = findChromeBinary();
  if (!chrome) {
    return {
      ok: false,
      profileDir,
      cdpUrl: CHROME_CDP_URL,
      error: 'Google Chrome binary not found.',
    };
  }
  const args = [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${CHROME_CDP_PORT}`,
    '--no-first-run',
    '--no-default-browser-check',
  ];
  if (url && /^https?:\/\//i.test(url.trim())) {
    args.push(url.trim());
  }
  try {
    const child = spawn(chrome, args, {
      detached: true,
      windowsHide: false,
      shell: false,
      stdio: 'ignore',
    });
    child.unref();
    return { ok: true, profileDir, cdpUrl: CHROME_CDP_URL };
  } catch (err) {
    return {
      ok: false,
      profileDir,
      cdpUrl: CHROME_CDP_URL,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
