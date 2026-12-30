import { emitTaskEvent, type ComputerOverlayEvent } from '../../shared/event-hub/eventHub.ts';
import type { ComputerUseRepository } from './computerUseRepo.ts';
import type { ComputerToolResult, ScreenshotSnapshot } from '../../shared/contracts/computerUseTypes.ts';
import { deskMcpManager } from './deskMcpManager.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { screenshotFreshness } from './screenshotFreshness.ts';

export interface CaptureScreenshotOptions {
  agentId?: string;
  agentName?: string;
  taskId?: string;
  scale?: number;
  format?: 'png' | 'jpeg';
  window?: string;
  hwnd?: number;
  region?: string;
  quality?: number;
}

export interface CaptureScreenshotContext {
  currentTaskId: string | null;
  controllingAgentId: string | null;
  controllingAgentName: string | null;
  activeWindow: string | null;
  screenResolution: string | null;
  currentOperation: string | null;
  repo: () => ComputerUseRepository;
  pushRecentAction: (toolName: string, status: ComputerToolResult['status'], agentName: string) => void;
  emitOverlay: (partial: Omit<ComputerOverlayEvent, 'type' | 'sessionId' | 'agentId' | 'agentName' | 'timestamp'> & { sessionId?: string; agentId?: string; agentName?: string }) => void;
  onResolution: (resolution: string) => void;
  onActiveWindow: (title: string) => void;
  onScreenshot: (snapshot: ScreenshotSnapshot) => void;
}

export async function refreshDeskMcpMeta(
  onResolution: (resolution: string) => void,
  onActiveWindow: (title: string) => void,
): Promise<void> {
  if (!deskMcpManager.isConnected() || killSwitch.isStopped()) return;
  try {
    const screenRes = await deskMcpManager.callTool('computer_screeninfo', {}, { timeoutMs: 8000 });
    if (!screenRes.isError && screenRes.text) {
      const match = screenRes.text.match(/(\d{3,5})\s*[x×]\s*(\d{3,5})/i);
      if (match) onResolution(`${match[1]}x${match[2]}`);
    }
  } catch {
    // Non-fatal
  }
  if (killSwitch.isStopped()) return;
  try {
    const winRes = await deskMcpManager.callTool('computer_active_window', {}, { timeoutMs: 8000 });
    if (!winRes.isError && winRes.text) {
      const parsed = JSON.parse(winRes.text) as { title?: string };
      if (parsed.title) onActiveWindow(parsed.title);
    }
  } catch {
    // Non-fatal
  }
}

export async function captureDesktopScreenshot(
  ctx: CaptureScreenshotContext,
  options?: CaptureScreenshotOptions,
): Promise<ComputerToolResult> {
  const started = Date.now();
  try {
    killSwitch.assertAuthorized();
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    const agentName = options?.agentName ?? 'User';
    ctx.pushRecentAction('computer_screenshot', 'blocked', agentName);
    ctx.repo().appendLog({
      agentId: options?.agentId ?? 'user',
      agentName,
      taskId: options?.taskId ?? ctx.currentTaskId ?? undefined,
      toolName: 'computer_screenshot',
      source: 'desk_mcp',
      actionSummary: 'Blocked screenshot capture (Emergency Stop active)',
      args: { format: options?.format ?? 'png', scale: options?.scale ?? 1 },
      status: 'blocked',
      verified: false,
      error,
    });
    return {
      ok: false,
      status: 'blocked',
      toolName: 'computer_screenshot',
      source: 'desk_mcp',
      text: '',
      error,
      verified: false,
      durationMs: Date.now() - started,
    };
  }

  if (!deskMcpManager.isConnected()) {
    await deskMcpManager.start();
  }
  killSwitch.assertAuthorized();

  const format = options?.format ?? 'png';
  const scale = options?.scale ?? 1;
  const shotArgs: Record<string, unknown> = { format, scale };
  if (typeof options?.window === 'string' && options.window.trim()) shotArgs.window = options.window.trim();
  if (typeof options?.hwnd === 'number' && Number.isFinite(options.hwnd)) shotArgs.hwnd = Math.trunc(options.hwnd);
  if (typeof options?.region === 'string' && options.region.trim()) shotArgs.region = options.region.trim();
  if (typeof options?.quality === 'number' && Number.isFinite(options.quality)) shotArgs.quality = Math.trunc(options.quality);

  ctx.emitOverlay({
    sessionId: options?.taskId ?? ctx.currentTaskId ?? undefined,
    agentId: options?.agentId ?? ctx.controllingAgentId ?? 'user',
    agentName: options?.agentName ?? ctx.controllingAgentName ?? 'User',
    action: 'screenshot',
    state: 'OBSERVING',
    hasCoords: false,
    windowLabel: options?.window ?? ctx.activeWindow ?? undefined,
    status: 'started',
  });

  const output = await deskMcpManager.callTool(
    'computer_screenshot',
    shotArgs,
    { timeoutMs: 20_000, taskId: options?.taskId ?? ctx.currentTaskId ?? 'computer-use-screenshot' },
  );

  let nextResolution = ctx.screenResolution;
  if (!output.isError && output.images.length > 0) {
    const img = output.images[0];
    const dimMatch = output.text.match(/(\d{2,5})x(\d{2,5})/);
    const width = dimMatch ? Number(dimMatch[1]) : undefined;
    const height = dimMatch ? Number(dimMatch[2]) : undefined;
    if (width && height) {
      nextResolution = `${width}x${height}`;
      ctx.onResolution(nextResolution);
    }

    const snapshot: ScreenshotSnapshot = {
      dataUrl: `data:${img.mimeType};base64,${img.data}`,
      mimeType: img.mimeType,
      width,
      height,
      activeWindow: ctx.activeWindow ?? undefined,
      screenResolution: nextResolution ?? undefined,
      currentOperation: ctx.currentOperation ?? undefined,
      capturedAt: new Date().toISOString(),
    };
    ctx.onScreenshot(snapshot);
    screenshotFreshness.recordCapture(options?.taskId ?? ctx.currentTaskId ?? undefined, ctx.activeWindow);
    try {
      emitTaskEvent({
        type: 'computer.screenshot',
        capturedAt: snapshot.capturedAt,
        width,
        height,
        activeWindow: ctx.activeWindow ?? undefined,
      });
    } catch {
      // ignore
    }
  }

  const ok = !output.isError && output.images.length > 0;
  const res: ComputerToolResult = {
    ok,
    status: ok ? 'verified' : 'error',
    toolName: 'computer_screenshot',
    source: 'desk_mcp',
    text: output.text,
    images: output.images,
    raw: output.raw,
    error: output.isError ? output.text : undefined,
    verified: ok,
    durationMs: Date.now() - started,
  };

  const agentName = options?.agentName ?? 'User';
  ctx.pushRecentAction('computer_screenshot', res.status, agentName);
  ctx.repo().appendLog({
    agentId: options?.agentId ?? 'user',
    agentName,
    taskId: options?.taskId ?? ctx.currentTaskId ?? undefined,
    toolName: 'computer_screenshot',
    source: 'desk_mcp',
    actionSummary: 'Capture Windows desktop screenshot',
    args: { format, scale },
    status: res.status,
    verified: res.verified,
    resultSummary: res.text,
    error: res.error,
  });
  return res;
}
