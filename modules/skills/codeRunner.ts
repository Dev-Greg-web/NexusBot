import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ComputerToolResult, NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import {
  assertPathInsideWorkspace,
  buildIsolatedRunnerEnv,
  inspectCodeSafety,
  validateInputFileName,
  type CodeRunnerInputFile,
  type CodeRunnerLanguage,
} from './codeRunnerSecurity.ts';

const MAX_OUTPUT_CHARS = 64_000;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 60_000;
const MIN_TIMEOUT_MS = 100;
const MAX_FILE_PREVIEW_BYTES = 16_384;

export interface CodeRunnerOutputFile {
  name: string;
  size: number;
  preview?: string;
}

export interface CodeRunResult {
  ok: boolean;
  status: 'verified' | 'error' | 'blocked' | 'cancelled' | 'unavailable';
  language: CodeRunnerLanguage;
  interpreter?: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  aborted: boolean;
  workspaceDir: string;
  outputFiles: CodeRunnerOutputFile[];
  securityBoundaries: string[];
  error?: string;
}

export interface InterpreterInfo {
  available: boolean;
  command: string;
  version?: string;
  error?: string;
}

export const CODE_RUNNER_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'code_runner_status',
    source: 'local_shell',
    title: 'Code Runner Interpreter Status',
    description: 'Detect available local Python and Node.js interpreters and security boundaries without running user code.',
    inputSchema: { type: 'object', properties: {} },
    requiredPermission: 'computer.observe',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'code_run',
    source: 'local_shell',
    title: 'Run Code in Restricted Workspace',
    description:
      'Execute Python or JavaScript/Node.js code inside an ephemeral isolated temp workspace with sanitized environment, timeout, process-tree termination, path-traversal blocking, and static safety checks.',
    inputSchema: {
      type: 'object',
      properties: {
        language: { type: 'string', enum: ['python', 'javascript'], description: 'Language runtime to execute.' },
        code: { type: 'string', description: 'Source code to execute.' },
        args: { type: 'array', items: { type: 'string' }, description: 'Optional CLI arguments.' },
        inputFiles: {
          type: 'array',
          description: 'Optional relative input files created inside the isolated workspace.',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, content: { type: 'string' } },
            required: ['name', 'content'],
          },
        },
        timeoutMs: { type: 'number', description: 'Execution timeout in ms (100–60000, default 10000).' },
        allowNetwork: { type: 'boolean', description: 'Allow network module imports (default false).' },
        keepWorkspace: { type: 'boolean', description: 'Keep temp workspace after run for inspection (default false).' },
      },
      required: ['language', 'code'],
    },
    requiredPermission: 'computer.terminal',
    mutating: true,
    sensitive: false,
  },
];

function probeInterpreter(candidates: string[]): InterpreterInfo {
  for (const cmd of candidates) {
    try {
      const res = spawnSync(cmd, ['--version'], {
        windowsHide: true,
        timeout: 4000,
        encoding: 'utf8',
      });
      if (!res.error && res.status === 0) {
        const version = `${res.stdout || ''}${res.stderr || ''}`.trim().split(/\r?\n/)[0];
        return { available: true, command: cmd, version: version || 'detected' };
      }
    } catch {
      // Try next candidate
    }
  }
  return {
    available: false,
    command: candidates[0] ?? 'unknown',
    error: `Interpreter not found (tried: ${candidates.join(', ')}).`,
  };
}

export function detectInterpreters(): Record<CodeRunnerLanguage, InterpreterInfo> {
  return {
    python: probeInterpreter(['python', 'py', 'python3']),
    javascript: probeInterpreter([process.execPath, 'node']),
  };
}

import { killProcessTreeSafe } from '../computer-use/processSpawn.ts';

function killProcessTree(child: ReturnType<typeof spawn>): void {
  killProcessTreeSafe(child);
  try { child.stdout?.destroy(); } catch { /* ignore */ }
  try { child.stderr?.destroy(); } catch { /* ignore */ }
}

function collectOutputFiles(runDir: string, entryFileName: string, inputNames: Set<string>): CodeRunnerOutputFile[] {
  const out: CodeRunnerOutputFile[] = [];
  if (!existsSync(runDir)) return out;
  for (const entry of readdirSync(runDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (entry.name === entryFileName || inputNames.has(entry.name)) continue;
    const full = path.join(runDir, entry.name);
    try {
      const st = statSync(full);
      const preview = st.size <= MAX_FILE_PREVIEW_BYTES ? readFileSync(full, 'utf8') : undefined;
      out.push({ name: entry.name, size: st.size, preview });
    } catch {
      // Skip unreadable file
    }
  }
  return out;
}

export async function runCodeSafely(opts: {
  language: CodeRunnerLanguage;
  code: string;
  args?: string[];
  inputFiles?: CodeRunnerInputFile[];
  timeoutMs?: number;
  allowNetwork?: boolean;
  keepWorkspace?: boolean;
  interpreterOverride?: string;
  signal?: AbortSignal;
}): Promise<CodeRunResult> {
  const started = Date.now();
  const baseTemp = path.join(os.tmpdir(), 'nexus-code-runner');
  const runDir = path.join(baseTemp, `run-${randomUUID().slice(0, 12)}`);
  const securityBoundaries = [
    'Ephemeral isolated working directory in OS temp',
    'Sanitized allowlist environment (API keys & NEXUS secrets stripped)',
    'Static safety guard (blocks destructive OS commands, secrets, traversal, default network)',
    opts.language === 'javascript'
      ? 'Node.js runtime --permission filesystem lock (--allow-fs-read/write restricted to workspace)'
      : 'Python -I isolated mode (note: Python does not enforce OS-level filesystem/network syscall sandboxing)',
    'Emergency Stop gate + timeout + process-tree termination (taskkill /T /F)',
  ];

  const makeEarly = (
    status: CodeRunResult['status'],
    error: string,
  ): CodeRunResult => ({
    ok: false,
    status,
    language: opts.language,
    stdout: '',
    stderr: '',
    exitCode: null,
    durationMs: Date.now() - started,
    timedOut: false,
    aborted: status === 'cancelled',
    workspaceDir: runDir,
    outputFiles: [],
    securityBoundaries,
    error,
  });

  // 1. Emergency Stop check
  try {
    killSwitch.assertAuthorized();
  } catch (err) {
    return makeEarly('blocked', err instanceof Error ? err.message : String(err));
  }

  if (typeof opts.code !== 'string' || !opts.code.trim()) {
    return makeEarly('error', 'Code must be a non-empty string.');
  }

  // 2. Static security inspection
  const safety = inspectCodeSafety(opts.language, opts.code, Boolean(opts.allowNetwork));
  if (!safety.allowed) {
    return makeEarly('blocked', safety.reason ?? 'Blocked by code runner security policy.');
  }

  // 3. Interpreter resolution
  const interpreter = opts.interpreterOverride
    ? probeInterpreter([opts.interpreterOverride])
    : detectInterpreters()[opts.language];
  if (!interpreter.available) {
    return makeEarly(
      'unavailable',
      `Interpreter for "${opts.language}" is unavailable: ${interpreter.error ?? 'not installed'}`,
    );
  }

  // 4. Create ephemeral workspace and validate input files
  const entryFileName = opts.language === 'python' ? 'main.py' : 'main.mjs';
  const entryPath = path.join(runDir, entryFileName);
  const inputNames = new Set<string>();
  try {
    mkdirSync(runDir, { recursive: true });
    for (const file of opts.inputFiles ?? []) {
      const target = validateInputFileName(file.name, runDir);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, file.content, 'utf8');
      assertPathInsideWorkspace(target, runDir);
      inputNames.add(path.basename(target));
    }
    writeFileSync(entryPath, opts.code, 'utf8');
  } catch (err) {
    try { rmSync(runDir, { recursive: true, force: true }); } catch { /* ignore */ }
    const msg = err instanceof Error ? err.message : String(err);
    const isBlocked = /traversal|access denied|security violation/i.test(msg);
    return makeEarly(isBlocked ? 'blocked' : 'error', msg);
  }

  const timeoutMs =
    typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs)
      ? Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, Math.round(opts.timeoutMs)))
      : DEFAULT_TIMEOUT_MS;

  const userArgs = Array.isArray(opts.args) ? opts.args.map((a) => String(a)) : [];
  const spawnArgs =
    opts.language === 'python'
      ? ['-I', entryPath, ...userArgs]
      : ['--permission', `--allow-fs-read=${runDir}`, `--allow-fs-write=${runDir}`, entryPath, ...userArgs];

  const combinedSignal = killSwitch.combineSignal(opts.signal);
  if (combinedSignal.aborted) {
    if (!opts.keepWorkspace) {
      try { rmSync(runDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    return makeEarly('cancelled', 'Execution cancelled before start.');
  }

  return new Promise<CodeRunResult>((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const child = spawn(interpreter.command, spawnArgs, {
      cwd: runDir,
      windowsHide: true,
      env: buildIsolatedRunnerEnv(runDir),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const finalize = (exitCode: number | null, errMessage?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      combinedSignal.removeEventListener('abort', onAbort);
      const outputFiles = collectOutputFiles(runDir, entryFileName, inputNames);
      if (!opts.keepWorkspace) {
        try {
          rmSync(runDir, { recursive: true, force: true });
        } catch {
          child.once('close', () => {
            try { rmSync(runDir, { recursive: true, force: true }); } catch { /* ignore */ }
          });
        }
      }
      const ok = !timedOut && !aborted && !errMessage && exitCode === 0;
      const status: CodeRunResult['status'] = aborted
        ? 'cancelled'
        : ok
          ? 'verified'
          : 'error';
      resolve({
        ok,
        status,
        language: opts.language,
        interpreter: interpreter.version ? `${interpreter.command} (${interpreter.version})` : interpreter.command,
        stdout: stdout.slice(0, MAX_OUTPUT_CHARS),
        stderr: stderr.slice(0, MAX_OUTPUT_CHARS),
        exitCode,
        durationMs: Date.now() - started,
        timedOut,
        aborted,
        workspaceDir: runDir,
        outputFiles,
        securityBoundaries,
        error: errMessage ?? (timedOut ? `Execution timed out after ${timeoutMs}ms.` : aborted ? 'Execution aborted by Emergency Stop or cancellation.' : !ok ? `Process exited with code ${exitCode ?? 'unknown'}.` : undefined),
      });
    };

    const onAbort = () => {
      aborted = true;
      killProcessTree(child);
      finalize(null, 'Execution aborted by Emergency Stop or cancellation.');
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
      finalize(null, `Execution timed out after ${timeoutMs}ms.`);
    }, timeoutMs);

    combinedSignal.addEventListener('abort', onAbort, { once: true });

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_CHARS) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_CHARS) stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => finalize(null, err.message));
    child.on('close', (code) => finalize(code));
  });
}

export async function executeCodeRunnerTool(
  toolName: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<ComputerToolResult> {
  const started = Date.now();
  if (toolName === 'code_runner_status') {
    const info = detectInterpreters();
    return {
      ok: true,
      status: 'verified',
      toolName,
      source: 'local_shell',
      verified: true,
      text: JSON.stringify(info, null, 2),
      raw: info,
      durationMs: Date.now() - started,
    };
  }
  if (toolName !== 'code_run') {
    return {
      ok: false,
      status: 'error',
      toolName,
      source: 'local_shell',
      verified: false,
      text: '',
      error: `Unknown code runner tool: ${toolName}`,
      durationMs: Date.now() - started,
    };
  }

  const language: CodeRunnerLanguage = args.language === 'python' ? 'python' : 'javascript';
  const code = typeof args.code === 'string' ? args.code : '';
  const cliArgs = Array.isArray(args.args) ? args.args.map((a) => String(a)) : undefined;
  const inputFiles = Array.isArray(args.inputFiles)
    ? (args.inputFiles as CodeRunnerInputFile[]).filter((f) => f && typeof f.name === 'string' && typeof f.content === 'string')
    : undefined;
  const res = await runCodeSafely({
    language,
    code,
    args: cliArgs,
    inputFiles,
    timeoutMs: typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined,
    allowNetwork: Boolean(args.allowNetwork),
    keepWorkspace: Boolean(args.keepWorkspace),
    signal,
  });

  const textParts = [
    `Status: ${res.status} | Exit code: ${res.exitCode ?? 'n/a'} | Duration: ${res.durationMs}ms`,
    res.stdout.trim() ? `[stdout]\n${res.stdout.trim()}` : '',
    res.stderr.trim() ? `[stderr]\n${res.stderr.trim()}` : '',
    res.outputFiles.length ? `[outputFiles]\n${res.outputFiles.map((f) => `- ${f.name} (${f.size} bytes)`).join('\n')}` : '',
  ].filter(Boolean);

  return {
    ok: res.ok,
    status: res.status === 'unavailable' ? 'error' : res.status,
    toolName,
    source: 'local_shell',
    verified: res.ok,
    text: textParts.join('\n\n'),
    error: res.error,
    raw: res,
    durationMs: res.durationMs,
  };
}
