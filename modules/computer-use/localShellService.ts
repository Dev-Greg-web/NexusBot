import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import { isSecurityViolation } from './computerUsePermissions.ts';
import type { ComputerToolResult, NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { validateApprovedPath } from './localFileService.ts';
import { killProcessTreeSafe } from './processSpawn.ts';

const MAX_OUTPUT_CHARS = 16_000;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;
const STRIPPED_ENV_KEYS = ['GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'GROQ_API_KEY', 'NEXUS_MASTER_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY'];
const SHELL_SENSITIVE_BLOCK_PATTERN = /(?:-(?:encodedcommand|enc)\b|\.nexus-master\.key|\.nexus-secrets\.enc\.json|\.nexus-companion\.token|\bnexus\.db\b|(?:^|[\s"'\\/])\.env(?:\.|$|[\s"']))/i;

export function buildSanitizedShellEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of STRIPPED_ENV_KEYS) {
    delete env[key];
  }
  return env;
}

function killProcessTree(child: ReturnType<typeof spawn>): void {
  killProcessTreeSafe(child);
  try { child.stdout?.destroy(); } catch { /* ignore */ }
  try { child.stderr?.destroy(); } catch { /* ignore */ }
}

export const LOCAL_SHELL_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'shell_exec',
    source: 'local_shell',
    title: 'Run PowerShell Command',
    description:
      'Execute an ordinary non-elevated Windows PowerShell command locally inside an approved directory. Respects Emergency Stop, timeouts, and security boundaries.',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'PowerShell command to execute.' },
        cwd: { type: 'string', description: 'Optional working directory (defaults to workspace).' },
        timeoutMs: { type: 'number', description: 'Optional timeout in ms (max 120000).' },
      },
      required: ['command'],
    },
    requiredPermission: 'computer.terminal',
    mutating: true,
    sensitive: false,
  },
];

export async function executeLocalShellTool(
  toolName: string,
  args: Record<string, unknown>,
  options: {
    approvedDirs: string[];
    allowAllUserDirs?: boolean;
    signal?: AbortSignal;
  },
): Promise<ComputerToolResult> {
  const started = Date.now();
  const finish = (
    partial: Omit<ComputerToolResult, 'toolName' | 'source' | 'durationMs'>,
  ): ComputerToolResult => ({
    ...partial,
    toolName,
    source: 'local_shell',
    durationMs: Date.now() - started,
  });

  if (toolName !== 'shell_exec') {
    return finish({
      ok: false,
      status: 'error',
      verified: false,
      text: '',
      error: `Unknown shell tool: ${toolName}`,
    });
  }

  // Hard backend kill-switch gate before spawning any shell command
  try {
    killSwitch.assertAuthorized();
  } catch (err) {
    return finish({
      ok: false,
      status: 'blocked',
      verified: false,
      text: '',
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const command = typeof args.command === 'string' ? args.command.trim() : '';
  if (!command) {
    return finish({
      ok: false,
      status: 'error',
      verified: false,
      text: '',
      error: 'PowerShell command is required.',
    });
  }

  if (isSecurityViolation({ command }) || SHELL_SENSITIVE_BLOCK_PATTERN.test(command)) {
    return finish({
      ok: false,
      status: 'blocked',
      verified: false,
      text: '',
      error: 'Blocked: command attempts UAC bypass, encoded execution, security tampering, credential/secret access, or destructive OS action.',
    });
  }

  let cwd = '';
  if (typeof args.cwd === 'string' && args.cwd.trim()) {
    try {
      cwd = validateApprovedPath(args.cwd, options.approvedDirs, {
        allowAllUserDirs: options.allowAllUserDirs,
      });
    } catch (err) {
      return finish({
        ok: false,
        status: 'blocked',
        verified: false,
        text: '',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  } else {
    const firstApproved = options.approvedDirs.find((d) => existsSync(d));
    if (firstApproved) {
      cwd = firstApproved;
    } else if (options.allowAllUserDirs && existsSync(os.homedir())) {
      cwd = os.homedir();
    } else {
      return finish({
        ok: false,
        status: 'blocked',
        verified: false,
        text: '',
        error: 'No approved working directory is available for shell execution.',
      });
    }
  }

  const timeoutMs =
    typeof args.timeoutMs === 'number' && Number.isFinite(args.timeoutMs)
      ? Math.max(1000, Math.min(MAX_TIMEOUT_MS, Math.round(args.timeoutMs)))
      : DEFAULT_TIMEOUT_MS;

  const combinedSignal = killSwitch.combineSignal(options.signal);
  if (combinedSignal.aborted) {
    return finish({
      ok: false,
      status: 'cancelled',
      verified: false,
      text: '',
      error: 'Command cancelled before start.',
    });
  }

  return new Promise<ComputerToolResult>((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    try {
      killSwitch.assertAuthorized();
    } catch (err) {
      resolve(
        finish({
          ok: false,
          status: 'blocked',
          verified: false,
          text: '',
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return;
    }

    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
      { cwd, windowsHide: true, env: buildSanitizedShellEnv() },
    );

    const finalize = (result: ComputerToolResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      combinedSignal.removeEventListener('abort', onAbort);
      resolve(result);
    };

    const onAbort = () => {
      killProcessTree(child);
      finalize(
        finish({
          ok: false,
          status: 'cancelled',
          verified: false,
          text: stdout.slice(0, MAX_OUTPUT_CHARS),
          error: 'Command aborted by Emergency Stop or cancellation.',
        }),
      );
    };

    const timer = setTimeout(() => {
      killProcessTree(child);
      finalize(
        finish({
          ok: false,
          status: 'error',
          verified: false,
          text: stdout.length > MAX_OUTPUT_CHARS
            ? `${stdout.slice(0, MAX_OUTPUT_CHARS)}\n[output truncated at ${MAX_OUTPUT_CHARS} chars]`
            : stdout,
          error: `PowerShell command timed out after ${timeoutMs}ms; process termination was requested and side effects may be uncertain.`,
          raw: { timedOut: true, outcomeUncertain: true, cwd },
        }),
      );
    }, timeoutMs);

    combinedSignal.addEventListener('abort', onAbort, { once: true });

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_CHARS) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_CHARS) stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      finalize(
        finish({
          ok: false,
          status: 'error',
          verified: false,
          text: '',
          error: err.message,
        }),
      );
    });
    child.on('close', (code) => {
      const ok = code === 0;
      const stdoutTruncated = stdout.length >= MAX_OUTPUT_CHARS;
      const stderrTruncated = stderr.length >= MAX_OUTPUT_CHARS;
      const outText = stdout.trim() + (stdoutTruncated ? `\n[output truncated at ${MAX_OUTPUT_CHARS} chars]` : '');
      const errText = stderr.trim() + (stderrTruncated ? `\n[stderr truncated at ${MAX_OUTPUT_CHARS} chars]` : '');
      const combined = [outText, errText ? `[stderr]\n${errText}` : '']
        .filter(Boolean)
        .join('\n\n');
      finalize(
        finish({
          ok,
          status: ok ? 'verified' : 'error',
          verified: ok,
          text: combined || `(exit code ${code ?? 'unknown'})`,
          error: ok ? undefined : `Exit code ${code ?? 'unknown'}${stderr.trim() ? `: ${stderr.trim().slice(0, 400)}` : ''}`,
          raw: { exitCode: code, cwd, stdoutTruncated, stderrTruncated },
        }),
      );
    });
  });
}
