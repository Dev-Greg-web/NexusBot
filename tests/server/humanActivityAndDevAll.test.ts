import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { HumanActivityDetector } from '../../modules/computer-use/humanActivityDetector.ts';
// @ts-expect-error dev-all.mjs is an ESM Node script without declaration files.
import { checkTcpPortOpen, probeNexusBackend, probeViteFrontend } from '../../scripts/dev-all.mjs';

const servers: http.Server[] = [];

function startMockServer(handler: http.RequestListener): Promise<number> {
  return new Promise((resolve) => {
    const srv = http.createServer(handler);
    servers.push(srv);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve(typeof addr === 'object' && addr ? addr.port : 0);
    });
  });
}

describe('HumanActivityDetector', () => {
  it('ignores idle cursor and AI mouse actions, triggers on sustained physical human movement', () => {
    const detector = new HumanActivityDetector({
      moveThresholdPx: 30,
      confirmWindowMs: 500,
      requiredConsecutiveMoves: 2,
      aiGraceMs: 200,
    });

    // Idle cursor never triggers
    expect(detector.evaluateCursorSample({ x: 100, y: 100, now: 1000, aiControlActive: true }).humanDetected).toBe(false);
    expect(detector.evaluateCursorSample({ x: 105, y: 102, now: 1040, aiControlActive: true }).humanDetected).toBe(false);
    expect(detector.evaluateCursorSample({ x: 105, y: 102, now: 2000, aiControlActive: true }).humanDetected).toBe(false);

    // AI mouse movement is ignored during active tool and grace period
    detector.beginAiMouseAction();
    expect(detector.evaluateCursorSample({ x: 400, y: 400, now: 2050, aiControlActive: true }).humanDetected).toBe(false);
    expect(detector.evaluateCursorSample({ x: 800, y: 600, now: 2090, aiControlActive: true }).humanDetected).toBe(false);
    detector.endAiMouseAction(2100);
    expect(detector.evaluateCursorSample({ x: 900, y: 700, now: 2150, aiControlActive: true }).humanDetected).toBe(false);

    // After grace period, sustained physical movement triggers detection
    expect(detector.evaluateCursorSample({ x: 100, y: 100, now: 2400, aiControlActive: true }).humanDetected).toBe(false);
    expect(detector.evaluateCursorSample({ x: 160, y: 100, now: 2440, aiControlActive: true }).humanDetected).toBe(false);
    const hit = detector.evaluateCursorSample({ x: 220, y: 100, now: 2480, aiControlActive: true });
    expect(hit.humanDetected).toBe(true);
    expect(hit.deltaPx).toBeGreaterThanOrEqual(30);
  });

  it('never triggers when AI control is inactive', () => {
    const detector = new HumanActivityDetector();
    expect(detector.evaluateCursorSample({ x: 0, y: 0, now: 0, aiControlActive: false }).humanDetected).toBe(false);
    expect(detector.evaluateCursorSample({ x: 500, y: 500, now: 40, aiControlActive: false }).humanDetected).toBe(false);
    expect(detector.evaluateCursorSample({ x: 900, y: 900, now: 80, aiControlActive: false }).humanDetected).toBe(false);
  });
});

describe('scripts/dev-all.mjs port probing', () => {
  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  it('detects reusable NEXUS backend and conflicts with unknown services', async () => {
    const nexusPort = await startMockServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'nexus-local-proxy' }));
    });
    expect(await checkTcpPortOpen(nexusPort)).toBe(true);
    expect((await probeNexusBackend(nexusPort)).state).toBe('reusable');

    const conflictPort = await startMockServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('other app');
    });
    expect((await probeNexusBackend(conflictPort)).state).toBe('conflict');
  });

  it('detects reusable Vite frontend and rejects unrelated services', async () => {
    const vitePort = await startMockServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<script type="module" src="/@vite/client"></script><div id="root"></div>');
    });
    expect((await probeViteFrontend(vitePort)).state).toBe('reusable');

    const otherPort = await startMockServer((_req, res) => {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('nope');
    });
    expect((await probeViteFrontend(otherPort)).state).toBe('conflict');
  });
});
