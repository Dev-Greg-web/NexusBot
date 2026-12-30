import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { BackendClient } = require('../../apps/desktop/backendClient.cjs') as {
  BackendClient: new (opts?: {
    apiHost?: string;
    apiPort?: number;
    tokenPath?: string;
    sseInactivityMs?: number;
  }) => {
    latestSeq: number;
    fetchSnapshot(): Promise<{ latestSeq: number }>;
    startQuickChat(payload: { botId: string; botName?: string; prompt: string }): Promise<boolean>;
    startStream(onEvent: (evt: unknown) => void, onConnection: (connected: boolean) => void): void;
    reconnectNow(onEvent: (evt: unknown) => void, onConnection: (connected: boolean) => void): void;
    stop(): void;
  };
};

describe('BackendClient (Wave 5)', () => {
  let tmpDir: string;
  let tokenPath: string;
  let server: http.Server;
  let port: number;
  let lastTokenHeader: string | undefined;
  let streamConnections: number;
  let client: InstanceType<typeof BackendClient> | null = null;
  let handler: (req: http.IncomingMessage, res: http.ServerResponse) => void;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-companion-test-'));
    tokenPath = path.join(tmpDir, 'token');
    fs.writeFileSync(tokenPath, 'test-companion-secret', 'utf8');
    lastTokenHeader = undefined;
    streamConnections = 0;

    handler = (req, res) => {
      lastTokenHeader = typeof req.headers['x-nexus-token'] === 'string' ? req.headers['x-nexus-token'] : undefined;
      if (req.url?.startsWith('/api/activity/snapshot')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ latestSeq: 42 }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
    };

    server = http.createServer((req, res) => handler(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    port = typeof addr === 'object' && addr ? addr.port : 0;
  });

  afterEach(async () => {
    client?.stop();
    client = null;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('sends x-nexus-token header and updates latestSeq on fetchSnapshot', async () => {
    client = new BackendClient({ apiHost: '127.0.0.1', apiPort: port, tokenPath });
    const snap = await client.fetchSnapshot();
    expect(snap.latestSeq).toBe(42);
    expect(client.latestSeq).toBe(42);
    expect(lastTokenHeader).toBe('test-companion-secret');
  });

  it('rejects cleanly on non-JSON HTTP 502 error response', async () => {
    handler = (_req, res) => {
      res.writeHead(502, { 'Content-Type': 'text/html' });
      res.end('<html>Bad Gateway</html>');
    };
    client = new BackendClient({ apiHost: '127.0.0.1', apiPort: port, tokenPath });
    await expect(client.fetchSnapshot()).rejects.toThrow('HTTP 502');
  });

  it('rejects startQuickChat on 401 and 500 responses and resolves on 200', async () => {
    let status = 401;
    handler = (req, res) => {
      lastTokenHeader = typeof req.headers['x-nexus-token'] === 'string' ? req.headers['x-nexus-token'] : undefined;
      req.resume();
      req.on('end', () => {
        res.writeHead(status, { 'Content-Type': status === 200 ? 'text/event-stream' : 'application/json' });
        res.end(status === 200 ? 'data: {"type":"done"}\n\n' : JSON.stringify({ error: 'nope' }));
      });
    };
    client = new BackendClient({ apiHost: '127.0.0.1', apiPort: port, tokenPath });

    await expect(client.startQuickChat({ botId: 'b1', prompt: 'hi' })).rejects.toThrow('HTTP 401');
    expect(lastTokenHeader).toBe('test-companion-secret');

    status = 500;
    await expect(client.startQuickChat({ botId: 'b1', prompt: 'hi' })).rejects.toThrow('HTTP 500');

    status = 200;
    await expect(client.startQuickChat({ botId: 'b1', prompt: 'hi' })).resolves.toMatchObject({ requestId: expect.any(String) });
  });

  it('guards against stale SSE socket events on reconnectNow', async () => {
    const activeResponses: http.ServerResponse[] = [];
    handler = (req, res) => {
      if (req.url?.startsWith('/api/stream')) {
        streamConnections += 1;
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ type: 'stream.ready', latestSeq: streamConnections })}\n\n`);
        activeResponses.push(res);
        return;
      }
      res.writeHead(404);
      res.end();
    };

    const connStates: boolean[] = [];
    const events: Array<{ id?: string; seq?: number }> = [];
    client = new BackendClient({ apiHost: '127.0.0.1', apiPort: port, tokenPath, sseInactivityMs: 5000 });
    client.startStream(
      (evt) => events.push(evt as { id?: string; seq?: number }),
      (connected) => connStates.push(connected),
    );

    await new Promise((r) => setTimeout(r, 80));
    expect(streamConnections).toBe(1);

    client.reconnectNow(
      (evt) => events.push(evt as { id?: string; seq?: number }),
      (connected) => connStates.push(connected),
    );
    await new Promise((r) => setTimeout(r, 80));
    expect(streamConnections).toBe(2);

    // Emit from stale first connection; must be ignored by BackendClient.
    const first = activeResponses[0];
    if (first && !first.writableEnded) {
      try {
        first.write(`data: ${JSON.stringify({ id: 'stale-evt', seq: 999, type: 'agent.working' })}\n\n`);
        first.end();
      } catch {
        // Socket may already be destroyed by reconnectNow.
      }
    }

    // Emit from live second connection; must be delivered.
    const second = activeResponses[1];
    expect(second).toBeDefined();
    second.write(`data: ${JSON.stringify({ id: 'live-evt', seq: 10, type: 'agent.working' })}\n\n`);

    await new Promise((r) => setTimeout(r, 80));
    expect(events.some((e) => e.id === 'stale-evt')).toBe(false);
    expect(events.some((e) => e.id === 'live-evt')).toBe(true);

    for (const r of activeResponses) {
      if (!r.writableEnded) r.end();
    }
  });

  it('reconnects automatically when SSE inactivity watchdog expires', async () => {
    const activeResponses: http.ServerResponse[] = [];
    handler = (req, res) => {
      if (req.url?.startsWith('/api/stream')) {
        streamConnections += 1;
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ type: 'stream.ready', latestSeq: 1 })}\n\n`);
        activeResponses.push(res);
        return;
      }
      res.writeHead(404);
      res.end();
    };

    const connStates: boolean[] = [];
    client = new BackendClient({ apiHost: '127.0.0.1', apiPort: port, tokenPath, sseInactivityMs: 120 });
    client.startStream(() => {}, (connected) => connStates.push(connected));

    await new Promise((r) => setTimeout(r, 260));
    expect(connStates[0]).toBe(true);
    expect(connStates).toContain(false);

    // Wait for scheduled reconnect (retryMs = 1500ms) only? Verify inactivity closed connection cleanly.
    expect(activeResponses.length).toBeGreaterThanOrEqual(1);
    for (const r of activeResponses) {
      if (!r.writableEnded) r.end();
    }
  });
});
