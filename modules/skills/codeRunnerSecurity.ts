import { realpathSync } from 'node:fs';
import path from 'node:path';
import { isProtectedPath } from '../computer-use/localFileService.ts';

export type CodeRunnerLanguage = 'python' | 'javascript';

export interface CodeRunnerInputFile {
  name: string;
  content: string;
}

const ALLOWED_WIN_ENV_KEYS = [
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'SYSTEMDRIVE',
  'PROCESSOR_ARCHITECTURE',
  'NUMBER_OF_PROCESSORS',
];

const DESTRUCTIVE_CODE_PATTERN =
  /(?:\b(?:format\s+[a-z]:|diskpart|bcdedit|net\s+user|reg\s+delete|shutdown\s+\/[rs]|takeown|icacls|set-mppreference|netsh\s+advfirewall|mimikatz|sekurlsa|runas|remove-item\s+.*-recurse|rd\s+\/s\s+\/q|del\s+\/f\s+\/s\s+\/q)|\brm\s+-rf\s+[\/~\\])/i;

const SECRET_ACCESS_PATTERN =
  /(?:\.nexus-master\.key|\.nexus-secrets\.enc\.json|\.nexus-companion\.token|\bnexus\.db\b|(?:^|[\s"'\\/])\.env(?:\.|$|[\s"'\\/])|[\\/]\.ssh[\\/]|[\\/]\.aws[\\/]|ntuser\.dat|login\s+data|cookies\.sqlite|key4\.db|logins\.json)/i;

const SYSTEM_PATH_PATTERN =
  /(?:[a-zA-Z]:\\(?:windows|program files|programdata|system32)|\/etc\/(?:passwd|shadow)|\/root\/)/i;

const PARENT_TRAVERSAL_PATTERN =
  /(?:['"`]\s*(?:\.\.[/\\]){1,}|path\.join\([^)]*['"`]\.\.['"`]|open\(\s*['"`]\.\.[/\\])/i;

const NETWORK_PATTERN_JS =
  /\b(?:fetch\s*\(|require\s*\(\s*['"`](?:node:)?(?:http|https|http2|net|dgram|tls|dns)['"`]\s*\)|from\s*['"`](?:node:)?(?:http|https|http2|net|dgram|tls|dns)['"`]|(?:XMLHttpRequest|WebSocket)\b)/i;

const NETWORK_PATTERN_PY =
  /\b(?:import\s+(?:socket|urllib|http|requests|httpx|aiohttp|ftplib|smtplib)|from\s+(?:socket|urllib|http|requests|httpx|aiohttp|ftplib|smtplib)\s+import)\b/i;

export function buildIsolatedRunnerEnv(runDir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ALLOWED_WIN_ENV_KEYS) {
    const val = process.env[key];
    if (val !== undefined) env[key] = val;
  }
  env.TMP = runDir;
  env.TEMP = runDir;
  env.HOME = runDir;
  env.USERPROFILE = runDir;
  env.PYTHONNOUSERSITE = '1';
  env.PYTHONDONTWRITEBYTECODE = '1';
  env.NO_PROXY = '*';
  return env;
}

export function validateInputFileName(rawName: string, runDir: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) throw new Error('Input file name must be non-empty.');
  if (trimmed.includes('\0')) throw new Error('Null byte in input file name.');
  if (path.isAbsolute(trimmed) || /^[a-zA-Z]:/.test(trimmed) || /^(\\\\|\/\/)/.test(trimmed)) {
    throw new Error(`Path traversal blocked: absolute or UNC path "${rawName}" is not allowed.`);
  }
  const withoutDrive = trimmed.replace(/^[a-zA-Z]:/, '');
  if (withoutDrive.includes(':')) {
    throw new Error(`Path traversal blocked: alternate data stream "${rawName}" is not allowed.`);
  }
  const normalizedSegments = trimmed.replace(/\\/g, '/').split('/');
  if (normalizedSegments.some((seg) => seg === '..' || seg === '.')) {
    throw new Error(`Path traversal blocked: relative traversal in "${rawName}" is not allowed.`);
  }
  const baseRun = path.resolve(runDir);
  const resolved = path.resolve(baseRun, trimmed);
  const rel = path.relative(baseRun, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path traversal blocked: "${rawName}" escapes the isolated runner workspace.`);
  }
  if (isProtectedPath(resolved) || SECRET_ACCESS_PATTERN.test(trimmed)) {
    throw new Error(`Access denied: "${rawName}" matches a protected or secret file pattern.`);
  }
  return resolved;
}

export function assertPathInsideWorkspace(targetPath: string, runDir: string): void {
  const realRoot = realpathSync(runDir);
  const realTarget = realpathSync(targetPath);
  const rel = path.relative(realRoot, realTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Security violation: "${targetPath}" resolves outside the isolated workspace.`);
  }
}

export function inspectCodeSafety(
  language: CodeRunnerLanguage,
  code: string,
  allowNetwork = false,
): { allowed: boolean; reason?: string } {
  if (DESTRUCTIVE_CODE_PATTERN.test(code)) {
    return {
      allowed: false,
      reason: 'Blocked: code contains destructive OS or privilege-escalation commands.',
    };
  }
  if (SECRET_ACCESS_PATTERN.test(code)) {
    return {
      allowed: false,
      reason: 'Blocked: code attempts to reference protected NEXUS secrets, credentials, or database files.',
    };
  }
  if (SYSTEM_PATH_PATTERN.test(code)) {
    return {
      allowed: false,
      reason: 'Blocked: code references protected system directories outside the isolated workspace.',
    };
  }
  if (PARENT_TRAVERSAL_PATTERN.test(code)) {
    return {
      allowed: false,
      reason: 'Blocked: code attempts parent-directory path traversal (`..`) outside the isolated workspace.',
    };
  }
  if (!allowNetwork) {
    const netRe = language === 'python' ? NETWORK_PATTERN_PY : NETWORK_PATTERN_JS;
    if (netRe.test(code)) {
      return {
        allowed: false,
        reason: 'Blocked: network access is disabled by default in @code_runner. Pass explicit allowNetwork=true only when authorized.',
      };
    }
  }
  return { allowed: true };
}
