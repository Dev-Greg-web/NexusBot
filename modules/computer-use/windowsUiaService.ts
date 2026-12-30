import { spawnSync } from 'node:child_process';
import path from 'node:path';
import type { ComputerToolResult, NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { wrapUntrustedScreenContent } from './screenContentGuard.ts';

export interface UiaElementInfo {
  name: string;
  controlType: string;
  automationId: string;
  value: string;
  enabled: boolean;
  toggleState?: string | null;
  rect: { x: number; y: number; w: number; h: number };
  patterns: string[];
}

export interface UiaInspectResult {
  ok: boolean;
  verified: boolean;
  windowTitle?: string;
  processId?: number;
  elements: UiaElementInfo[];
  wrappedText: string;
  error?: string;
}

export interface UiaActionResult {
  ok: boolean;
  verified: boolean;
  element?: string;
  afterState?: UiaElementInfo;
  wrappedText: string;
  error?: string;
}

const HELPER_PATH = path.resolve(process.cwd(), 'scripts', 'windows_uia_helper.ps1');

export function parseUiaInspectOutput(rawJson: string): UiaInspectResult {
  try {
    const parsed = JSON.parse(rawJson.trim()) as {
      ok?: boolean;
      verified?: boolean;
      windowTitle?: string;
      processId?: number;
      elements?: UiaElementInfo[];
      error?: string;
    };
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, verified: false, elements: [], wrappedText: '', error: 'Invalid UIA JSON output.' };
    }
    const elements = Array.isArray(parsed.elements) ? parsed.elements : [];
    const safePayload = {
      windowTitle: String(parsed.windowTitle ?? ''),
      processId: typeof parsed.processId === 'number' ? parsed.processId : undefined,
      elements: elements.map((e) => ({
        name: String(e.name ?? ''),
        controlType: String(e.controlType ?? ''),
        automationId: String(e.automationId ?? ''),
        value: String(e.value ?? ''),
        enabled: Boolean(e.enabled),
        toggleState: e.toggleState ?? null,
        rect: e.rect ?? { x: 0, y: 0, w: 0, h: 0 },
        patterns: Array.isArray(e.patterns) ? e.patterns.map(String) : [],
      })),
    };
    const wrappedText = wrapUntrustedScreenContent('uia_inspect_window', JSON.stringify(safePayload));
    return {
      ok: Boolean(parsed.ok),
      verified: Boolean(parsed.verified ?? parsed.ok),
      windowTitle: safePayload.windowTitle,
      processId: safePayload.processId,
      elements: safePayload.elements,
      wrappedText,
      error: parsed.error,
    };
  } catch {
    return { ok: false, verified: false, elements: [], wrappedText: '', error: 'Failed to parse UIA JSON output.' };
  }
}

export function inspectWindowUia(opts?: {
  windowTitle?: string;
  maxElements?: number;
  maxDepth?: number;
  timeoutMs?: number;
}): UiaInspectResult {
  killSwitch.assertAuthorized();
  if (process.platform !== 'win32') {
    return { ok: false, verified: false, elements: [], wrappedText: '', error: 'Windows UIA is only supported on Windows.' };
  }
  const maxElements = Math.min(Math.max(opts?.maxElements ?? 80, 1), 200);
  const maxDepth = Math.min(Math.max(opts?.maxDepth ?? 6, 1), 12);
  const timeoutMs = Math.min(Math.max(opts?.timeoutMs ?? 6000, 1000), 12_000);
  const args = [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', HELPER_PATH,
    '-Action', 'inspect',
    '-MaxElements', String(maxElements),
    '-MaxDepth', String(maxDepth),
  ];
  if (opts?.windowTitle) args.push('-WindowTitle', opts.windowTitle);
  const res = spawnSync('powershell.exe', args, { encoding: 'utf8', windowsHide: true, timeout: timeoutMs });
  if (res.error) {
    return { ok: false, verified: false, elements: [], wrappedText: '', error: res.error.message };
  }
  return parseUiaInspectOutput(res.stdout ?? '');
}

export function performUiaAction(opts: {
  op: 'invoke' | 'set_value' | 'focus' | 'toggle';
  windowTitle?: string;
  automationId?: string;
  name?: string;
  controlType?: string;
  value?: string;
  timeoutMs?: number;
}): UiaActionResult {
  killSwitch.assertAuthorized();
  if (process.platform !== 'win32') {
    return { ok: false, verified: false, wrappedText: '', error: 'Windows UIA is only supported on Windows.' };
  }
  if (!opts.automationId && !opts.name) {
    return { ok: false, verified: false, wrappedText: '', error: 'Provide automationId or name for uia_action.' };
  }
  const timeoutMs = Math.min(Math.max(opts.timeoutMs ?? 6000, 1000), 12_000);
  const args = [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', HELPER_PATH,
    '-Action', 'act',
    '-ElementOp', opts.op,
  ];
  if (opts.windowTitle) args.push('-WindowTitle', opts.windowTitle);
  if (opts.automationId) args.push('-AutomationId', opts.automationId);
  if (opts.name) args.push('-Name', opts.name);
  if (opts.controlType) args.push('-ControlType', opts.controlType);
  if (opts.value !== undefined) args.push('-Value', opts.value);

  const res = spawnSync('powershell.exe', args, { encoding: 'utf8', windowsHide: true, timeout: timeoutMs });
  if (res.error) {
    return { ok: false, verified: false, wrappedText: '', error: res.error.message };
  }
  try {
    const parsed = JSON.parse((res.stdout ?? '').trim()) as {
      ok?: boolean; verified?: boolean; element?: string; afterState?: UiaElementInfo; error?: string;
    };
    const wrappedText = wrapUntrustedScreenContent('uia_action', JSON.stringify(parsed));
    return {
      ok: Boolean(parsed.ok),
      verified: Boolean(parsed.verified),
      element: parsed.element,
      afterState: parsed.afterState,
      wrappedText,
      error: parsed.error ?? undefined,
    };
  } catch {
    return { ok: false, verified: false, wrappedText: '', error: 'Failed to parse UIA action output.' };
  }
}

export const UIA_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'uia_inspect_window',
    description: 'Odczytuje drzewo dostępności Windows UIA aktywnego lub wskazanego okna.',
    source: 'local_fs',
    requiredPermission: 'computer.observe',
    mutating: false,
    sensitive: false,
    inputSchema: {
      type: 'object',
      properties: {
        windowTitle: { type: 'string' },
        maxElements: { type: 'number' },
        maxDepth: { type: 'number' },
      },
    },
  },
  {
    name: 'uia_action',
    description: 'Wykonuje akcję UIA (invoke/set_value/focus/toggle) na kontrolce i weryfikuje stan po akcji.',
    source: 'local_fs',
    requiredPermission: 'computer.mouse',
    mutating: true,
    sensitive: false,
    inputSchema: {
      type: 'object',
      required: ['op'],
      properties: {
        op: { type: 'string', enum: ['invoke', 'set_value', 'focus', 'toggle'] },
        windowTitle: { type: 'string' },
        automationId: { type: 'string' },
        name: { type: 'string' },
        controlType: { type: 'string' },
        value: { type: 'string' },
      },
    },
  },
];

export function executeUiaTool(toolName: string, args: Record<string, unknown>): ComputerToolResult {
  const started = Date.now();
  if (toolName === 'uia_inspect_window') {
    const res = inspectWindowUia({
      windowTitle: typeof args.windowTitle === 'string' ? args.windowTitle : undefined,
      maxElements: typeof args.maxElements === 'number' ? args.maxElements : undefined,
      maxDepth: typeof args.maxDepth === 'number' ? args.maxDepth : undefined,
    });
    return {
      toolName, source: 'local_fs', ok: res.ok, status: res.ok ? 'verified' : 'error',
      text: res.wrappedText, error: res.ok ? undefined : res.error,
      verified: res.verified, durationMs: Date.now() - started,
    };
  }
  const op = String(args.op ?? 'invoke') as 'invoke' | 'set_value' | 'focus' | 'toggle';
  const res = performUiaAction({
    op,
    windowTitle: typeof args.windowTitle === 'string' ? args.windowTitle : undefined,
    automationId: typeof args.automationId === 'string' ? args.automationId : undefined,
    name: typeof args.name === 'string' ? args.name : undefined,
    controlType: typeof args.controlType === 'string' ? args.controlType : undefined,
    value: typeof args.value === 'string' ? args.value : undefined,
  });
  return {
    toolName, source: 'local_fs', ok: res.ok, status: res.ok ? 'verified' : 'error',
    text: res.wrappedText, error: res.ok ? undefined : res.error,
    verified: res.verified, durationMs: Date.now() - started,
  };
}
