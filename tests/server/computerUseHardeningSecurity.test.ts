import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import { ComputerUseRepository } from '../../modules/computer-use/computerUseRepo.ts';
import { redactComputerUseArgs } from '../../modules/computer-use/computerUseRedaction.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { deskMcpManager } from '../../modules/computer-use/deskMcpManager.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { handleComputerUseRoutes } from '../../apps/backend/routes/computerUseRoutes.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteActivityRepository } from '../../shared/database/repositories/activityRepo.ts';
import type { NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';

function mockRes() {
  let statusCode = 0;
  let payload: unknown = null;
  const res = {} as ServerResponse;
  const sendJson = (_r: ServerResponse, status: number, body: unknown) => {
    statusCode = status;
    payload = body;
  };
  return { res, sendJson, get: () => ({ statusCode, payload }) };
}

describe('Phase 0.1: API approval bypass, log redaction, and status screenshot bloat', () => {
  beforeEach(() => {
    initDatabase();
    killSwitch.release();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    killSwitch.release();
  });

  it('redacts computer_type text, computer_batch steps, sensitive keys, and secret tokens in SQLite logs', () => {
    const repo = new ComputerUseRepository(getDatabase());
    const direct = repo.appendLog({
      agentId: 'a1',
      agentName: 'Agent 1',
      toolName: 'computer_type',
      source: 'desk_mcp',
      actionSummary: 'type secret',
      args: { text: 'MySuperSecretPassword123!' },
      status: 'executed',
      verified: false,
    });
    expect(direct.argsJson).not.toContain('MySuperSecretPassword123!');
    expect(direct.argsJson).toContain('[REDACTED len=25]');

    const batchRedacted = redactComputerUseArgs('computer_batch', {
      steps: [
        { tool: 'computer_type', args: { text: 'Bearer eyJhbGciOiJIUzI1NiJ9.abc.def' } },
        { tool: 'computer_click', args: { x: 10, y: 20, apiKey: 'sk-1234567890abcdef1234' } },
      ],
      note: 'token sk-1234567890abcdef1234 leaked',
    });
    const serialized = JSON.stringify(batchRedacted);
    expect(serialized).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(serialized).not.toContain('sk-1234567890abcdef1234');
    expect(serialized).toContain('[REDACTED len=');
  });

  it('ignores body.userApproved=true on POST /api/computer-use/execute', async () => {
    const db = getDatabase();
    const agent = new SqliteAgentRepository(db).create({
      name: 'SecTestAgent',
      description: '',
      category: 'General',
      icon: 'cloud',
      color: 'blue',
      avatarColor: '#123456',
      instructions: '',
      role: 'specialist',
      proactive: false,
      capabilities: [],
      tools: [],
      permissions: { 'computer.keyboard': true, 'computer.observe': true, 'computer.files.write': true },
    });

    const spy = vi.spyOn(computerUseService, 'executeTool').mockResolvedValue({
      ok: false,
      status: 'blocked',
      toolName: 'computer_type',
      source: 'desk_mcp',
      text: '',
      error: 'blocked',
      verified: false,
      durationMs: 1,
    });

    const req = Readable.from([]) as unknown as IncomingMessage;
    const { res, sendJson, get } = mockRes();
    const handled = await handleComputerUseRoutes(
      'POST',
      '/api/computer-use/execute',
      req,
      res,
      async () => ({
        agentId: agent.id,
        toolName: 'computer_type',
        args: { text: 'hello' },
        userApproved: true,
      }),
      sendJson,
      new URLSearchParams(),
    );
    expect(handled).toBe(true);
    expect(get().statusCode).toBe(403);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ userApproved: false }));
  });

  it('does not persist base64 PNG dataUrl in computer.status activity_events and honors includeScreenshot=0', async () => {
    const shotTool: NormalizedComputerTool = {
      name: 'computer_screenshot',
      source: 'desk_mcp',
      description: 'screenshot',
      inputSchema: { type: 'object' },
      requiredPermission: 'computer.observe',
      mutating: false,
      sensitive: false,
    };
    const fakeBase64 = 'FAKEPNG'.repeat(200);
    vi.spyOn(deskMcpManager, 'isConnected').mockReturnValue(true);
    vi.spyOn(deskMcpManager, 'getDiscoveredTools').mockReturnValue([shotTool]);
    vi.spyOn(deskMcpManager, 'callTool').mockResolvedValue({
      isError: false,
      text: '1280x720 screenshot',
      images: [{ mimeType: 'image/png', data: fakeBase64 }],
      raw: {},
    });

    await computerUseService.captureScreenshot({ agentId: 'u', agentName: 'User', format: 'png', scale: 1 });

    // Full status returns latestScreenshot
    const full = computerUseService.getStatus();
    expect(full.latestScreenshot?.dataUrl).toContain(fakeBase64);
    expect(full.latestScreenshotMeta?.width).toBe(1280);

    // Trigger emitStatusEvent via pause()
    computerUseService.pause();
    computerUseService.resume();

    // GET /api/computer-use/status?includeScreenshot=0 omits base64 dataUrl
    const req = Readable.from([]) as unknown as IncomingMessage;
    const { res, sendJson, get } = mockRes();
    await handleComputerUseRoutes(
      'GET',
      '/api/computer-use/status',
      req,
      res,
      async () => ({}),
      sendJson,
      new URLSearchParams('includeScreenshot=0'),
    );
    const body = get().payload as { status: { latestScreenshot: unknown; latestScreenshotMeta?: { width?: number } } };
    expect(body.status.latestScreenshot).toBeNull();
    expect(body.status.latestScreenshotMeta?.width).toBe(1280);

    // Persisted activity_events must NOT contain base64 image data
    const recent = new SqliteActivityRepository(getDatabase()).listEventsSince(0, 50);
    const statusEvents = recent.filter((e) => e.type === 'computer.status');
    expect(statusEvents.length).toBeGreaterThan(0);
    for (const ev of statusEvents) {
      expect(JSON.stringify(ev.payload)).not.toContain(fakeBase64);
    }
  });
});
