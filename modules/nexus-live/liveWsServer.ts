import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import WebSocket, { WebSocketServer } from 'ws';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../shared/config/runtimeMode.ts';
import { getOrCreateCompanionToken, hasValidCompanionToken } from '../../shared/security/companionAuth.ts';
import { validateSessionCookie } from '../../shared/security/sessionAuth.ts';
import { isRecord, type LiveWsClientMessage, type LiveWsServerMessage } from './liveTypes.ts';

const LIVE_WS_PATH = '/api/live/ws';
const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;
const AUDIO_LIMIT_PER_SEC = 120;
const CONTROL_LIMIT_PER_SEC = 30;
const WINDOW_MS = 1000;

const LOOPBACK_REMOTE = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

function getAllowedOrigins(serverPort?: number): Set<string> {
  const apiPort = Number(process.env.NEXUS_API_PORT ?? 8787);
  const frontendUrl = (process.env.NEXUS_FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
  const set = new Set([
    `http://127.0.0.1:${apiPort}`,
    `http://localhost:${apiPort}`,
    frontendUrl,
    frontendUrl.replace('localhost', '127.0.0.1'),
    frontendUrl.replace('127.0.0.1', 'localhost'),
  ]);
  if (serverPort) {
    set.add(`http://127.0.0.1:${serverPort}`);
    set.add(`http://localhost:${serverPort}`);
  }
  return set;
}

const VALID_CLIENT_TYPES = new Set<LiveWsClientMessage['type']>([
  'session.start',
  'session.stop',
  'session.config',
  'consent.set',
  'input.text',
  'input.audio_pcm',
  'input.audio_flush',
  'tts.ended',
  'barge_in',
  'vision.capture',
  'vision.privacy',
  'tool.request',
  'handoff.to_orchestrator',
  'overlay.annotate',
  'overlay.clear',
  'reclaim_control',
  'emergency_stop',
  'voice_lock.enroll_start',
  'voice_lock.enroll_cancel',
  'voice_lock.clear',
]);

function firstHeader(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? '';
}

function rejectUpgrade(socket: Duplex, status: 401 | 403, message: string): void {
  const statusText = status === 401 ? 'Unauthorized' : 'Forbidden';
  socket.write(`HTTP/1.1 ${status} ${statusText}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${message}`);
  socket.destroy();
}

function hasValidTokenValue(token: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(token)) return false;
  const expected = getOrCreateCompanionToken();
  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function validateUpgradeSecurity(req: IncomingMessage, serverPort?: number): { ok: true; authenticated: boolean } | { ok: false; status: 401 | 403; message: string } {
  const remote = req.socket?.remoteAddress ?? '';
  if (!LOOPBACK_REMOTE.has(remote)) return { ok: false, status: 403, message: 'Loopback address required.' };
  const host = firstHeader(req.headers.host);
  if (host && !LOOPBACK_HOST_RE.test(host)) return { ok: false, status: 403, message: 'Loopback Host header required.' };
  const origin = firstHeader(req.headers.origin);
  const isElectronFileOrigin = origin === 'null' || origin.startsWith('file://');
  const allowed = getAllowedOrigins(serverPort);
  if (hasValidCompanionToken(req) && (!origin || isElectronFileOrigin || allowed.has(origin))) {
    return { ok: true, authenticated: true };
  }
  if (origin && !isElectronFileOrigin && !getAllowedOrigins().has(origin)) {
    return { ok: false, status: 403, message: 'Origin not allowed.' };
  }
  if (validateSessionCookie(req)) return { ok: true, authenticated: true };
  if (isElectronFileOrigin || !origin) return { ok: true, authenticated: false };
  return { ok: false, status: 401, message: 'Unauthorized Live WebSocket upgrade.' };
}

class SlidingWindowLimiter {
  private readonly timestamps: number[] = [];
  constructor(private readonly limit: number, private readonly windowMs = WINDOW_MS) {}

  allow(now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    while (this.timestamps.length > 0 && this.timestamps[0] <= cutoff) {
      this.timestamps.shift();
    }
    if (this.timestamps.length >= this.limit) return false;
    this.timestamps.push(now);
    return true;
  }
}

export function validateClientMessage(raw: unknown): LiveWsClientMessage | null {
  if (!isRecord(raw) || typeof raw.type !== 'string') return null;
  if (!VALID_CLIENT_TYPES.has(raw.type as LiveWsClientMessage['type'])) return null;
  if (raw.type === 'input.text' && typeof raw.text !== 'string') return null;
  if (raw.type === 'input.audio_pcm' && typeof raw.dataBase64 !== 'string') return null;
  if (raw.type === 'consent.set' && typeof raw.granted !== 'boolean') return null;
  if (raw.type === 'vision.privacy' && typeof raw.paused !== 'boolean') return null;
  if (raw.type === 'handoff.to_orchestrator' && typeof raw.prompt !== 'string') return null;
  if (raw.type === 'tool.request' && (typeof raw.toolName !== 'string' || !isRecord(raw.args))) return null;
  if (raw.type === 'overlay.annotate' && !isRecord(raw.annotation)) return null;
  return raw as LiveWsClientMessage;
}

export interface LiveWsServerOptions {
  server: Server;
  path?: string;
  onMessage?: (msg: LiveWsClientMessage, ws: WebSocket) => void | Promise<void>;
  onConnection?: (ws: WebSocket) => void;
  onClose?: (ws: WebSocket, remainingClients: number) => void;
}

export interface LiveWsServerHandle {
  wss: WebSocketServer;
  broadcast: (message: LiveWsServerMessage) => void;
  clientCount: () => number;
  close: () => Promise<void>;
}

export function attachLiveWsServer(options: LiveWsServerOptions): LiveWsServerHandle {
  const wsPath = options.path ?? LIVE_WS_PATH;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });

  const sendSafe = (ws: WebSocket, message: LiveWsServerMessage): void => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  };

  const authenticatedSockets = new WeakSet<WebSocket>();

  wss.on('connection', (ws) => {
    const audioLimiter = new SlidingWindowLimiter(AUDIO_LIMIT_PER_SEC);
    const controlLimiter = new SlidingWindowLimiter(CONTROL_LIMIT_PER_SEC);
    options.onConnection?.(ws);

    ws.on('close', () => {
      options.onClose?.(ws, wss.clients.size);
    });

    ws.on('message', (data) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(typeof data === 'string' ? data : data.toString('utf8'));
      } catch {
        sendSafe(ws, { type: 'error', code: 'INVALID_JSON', message: 'Nieprawidłowy JSON w wiadomości WebSocket.' });
        return;
      }

      if (isRecord(parsed) && parsed.type === 'auth') {
        const token = typeof parsed.token === 'string' ? parsed.token.trim() : '';
        if (hasValidTokenValue(token)) {
          authenticatedSockets.add(ws);
          return;
        }
        sendSafe(ws, { type: 'error', code: 'UNAUTHORIZED', message: 'Nieprawidłowy token autoryzacji WebSocket.' });
        ws.close(1008, 'Unauthorized');
        return;
      }

      if (!authenticatedSockets.has(ws)) {
        sendSafe(ws, { type: 'error', code: 'UNAUTHORIZED', message: 'Wymagana autoryzacja pierwszą ramką { type: "auth", token }.' });
        ws.close(1008, 'Unauthorized');
        return;
      }

      const msg = validateClientMessage(parsed);
      if (!msg) {
        sendSafe(ws, { type: 'error', code: 'INVALID_MESSAGE', message: 'Nieprawidłowy typ lub struktura wiadomości.' });
        return;
      }

      const isAudio = msg.type === 'input.audio_pcm';
      const allowed = isAudio ? audioLimiter.allow() : controlLimiter.allow();
      if (!allowed) {
        sendSafe(ws, {
          type: 'error',
          code: 'RATE_LIMITED',
          message: isAudio ? 'Przekroczono limit strumienia audio (120/s).' : 'Przekroczono limit komend kontrolnych (30/s).',
        });
        return;
      }

      Promise.resolve(options.onMessage?.(msg, ws)).catch((err) => {
        sendSafe(ws, {
          type: 'error',
          code: 'HANDLER_ERROR',
          message: err instanceof Error ? err.message : 'Błąd obsługi wiadomości Live.',
        });
      });
    });
  });

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    let pathname = '';
    try {
      pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    } catch {
      rejectUpgrade(socket, 403, 'Invalid URL.');
      return;
    }
    if (pathname !== wsPath) return;

    if (getRuntimeConfig().isCloud) {
      const body = JSON.stringify(
        unavailableInCloudPayload('NEXUS Live WebSocket', 'NEXUS Live WebSocket is unavailable in cloud mode.'),
      );
      socket.write(
        `HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
      );
      socket.destroy();
      return;
    }

    const addr = options.server.address();
    const serverPort = addr && typeof addr === 'object' ? addr.port : undefined;
    const security = validateUpgradeSecurity(req, serverPort);
    if (!security.ok) {
      rejectUpgrade(socket, security.status, security.message);
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      if (security.authenticated) {
        authenticatedSockets.add(ws);
      }
      wss.emit('connection', ws, req);
    });
  };

  options.server.on('upgrade', onUpgrade);

  return {
    wss,
    broadcast(message: LiveWsServerMessage): void {
      const payload = JSON.stringify(message);
      for (const client of wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(payload);
        }
      }
    },
    clientCount(): number {
      return wss.clients.size;
    },
    async close(): Promise<void> {
      options.server.off('upgrade', onUpgrade);
      for (const client of wss.clients) {
        try {
          client.close(1001, 'server_shutdown');
        } catch {
          // Ignore close errors
        }
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}
