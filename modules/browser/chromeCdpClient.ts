export interface CdpVersionInfo {
  Browser?: string;
  'Protocol-Version'?: string;
  'User-Agent'?: string;
  'V8-Version'?: string;
  webSocketDebuggerUrl?: string;
}

export interface CdpTargetInfo {
  id: string;
  type: string;
  title: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

interface PendingRpc {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface TargetConnection {
  targetId: string;
  wsUrl: string;
  ws: WebSocket;
  pending: Map<number, PendingRpc>;
  heartbeatTimer?: ReturnType<typeof setInterval>;
  closedByCaller: boolean;
}

export interface CdpClientOptions {
  host?: string;
  defaultTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  maxReconnectAttempts?: number;
}

export class ChromeCdpError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ChromeCdpError';
    this.code = code;
  }
}

export class ChromeCdpClient {
  private readonly host: string;
  private readonly defaultTimeoutMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly maxReconnectAttempts: number;
  private nextId = 1;
  private connections = new Map<string, TargetConnection>();

  constructor(options: CdpClientOptions = {}) {
    this.host = options.host ?? '127.0.0.1';
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 12_000;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 20_000;
    this.maxReconnectAttempts = options.maxReconnectAttempts ?? 2;
  }

  private baseUrl(port: number): string {
    return `http://${this.host}:${port}`;
  }

  private async httpJson<T>(
    port: number,
    path: string,
    init?: RequestInit & { timeoutMs?: number },
  ): Promise<T> {
    const timeoutMs = init?.timeoutMs ?? 5_000;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl(port)}${path}`, {
        ...init,
        signal: init?.signal ?? ctrl.signal,
      });
      if (!res.ok) {
        throw new ChromeCdpError('CDP_HTTP_ERROR', `CDP HTTP ${res.status} for ${path}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof ChromeCdpError) throw err;
      throw new ChromeCdpError('CHROME_CDP_DISCONNECTED', err instanceof Error ? err.message : String(err));
    } finally {
      clearTimeout(timer);
    }
  }

  async getVersion(port: number, timeoutMs = 2_500): Promise<CdpVersionInfo> {
    return this.httpJson<CdpVersionInfo>(port, '/json/version', { timeoutMs });
  }

  async listTargets(port: number, timeoutMs = 4_000): Promise<CdpTargetInfo[]> {
    const all = await this.httpJson<CdpTargetInfo[]>(port, '/json/list', { timeoutMs });
    return Array.isArray(all) ? all.filter((t) => t && t.type === 'page') : [];
  }

  async createTarget(port: number, url = 'about:blank'): Promise<CdpTargetInfo> {
    const encoded = encodeURIComponent(url);
    return this.httpJson<CdpTargetInfo>(port, `/json/new?${encoded}`, { method: 'PUT', timeoutMs: 8_000 });
  }

  async activateTarget(port: number, targetId: string): Promise<boolean> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4_000);
    try {
      const res = await fetch(`${this.baseUrl(port)}/json/activate/${encodeURIComponent(targetId)}`, {
        signal: ctrl.signal,
      });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async closeTarget(port: number, targetId: string): Promise<boolean> {
    this.disconnectTarget(targetId);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4_000);
    try {
      const res = await fetch(`${this.baseUrl(port)}/json/close/${encodeURIComponent(targetId)}`, {
        signal: ctrl.signal,
      });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async connectTarget(targetId: string, wsUrl: string): Promise<void> {
    const existing = this.connections.get(targetId);
    if (existing && existing.ws.readyState === WebSocket.OPEN && existing.wsUrl === wsUrl) {
      return;
    }
    if (existing) this.disconnectTarget(targetId);

    const conn = await this.openSocket(targetId, wsUrl);
    this.connections.set(targetId, conn);
  }

  private openSocket(targetId: string, wsUrl: string): Promise<TargetConnection> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(wsUrl);
      const conn: TargetConnection = {
        targetId,
        wsUrl,
        ws,
        pending: new Map(),
        closedByCaller: false,
      };

      const connectTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch { /* ignore */ }
        reject(new ChromeCdpError('CDP_CONNECT_TIMEOUT', `Timed out connecting to target ${targetId}`));
      }, 8_000);

      ws.addEventListener('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimer);
        if (this.heartbeatIntervalMs > 0) {
          conn.heartbeatTimer = setInterval(() => {
            if (conn.ws.readyState === WebSocket.OPEN) {
              this.sendOnConnection(conn, 'Runtime.evaluate', { expression: '1', returnByValue: true }, 4_000)
                .catch(() => { /* connection close handler cleans up */ });
            }
          }, this.heartbeatIntervalMs);
          conn.heartbeatTimer.unref?.();
        }
        resolve(conn);
      });

      ws.addEventListener('message', (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        const id = typeof msg.id === 'number' ? msg.id : undefined;
        if (id === undefined) return;
        const entry = conn.pending.get(id);
        if (!entry) return;
        conn.pending.delete(id);
        clearTimeout(entry.timer);
        if (msg.error && typeof msg.error === 'object') {
          const errObj = msg.error as { message?: string };
          entry.reject(new ChromeCdpError('CDP_RPC_ERROR', errObj.message ?? 'CDP error'));
        } else {
          entry.resolve((msg.result ?? {}) as Record<string, unknown>);
        }
      });

      const handleClose = () => {
        clearTimeout(connectTimer);
        if (conn.heartbeatTimer) clearInterval(conn.heartbeatTimer);
        for (const [id, entry] of conn.pending.entries()) {
          clearTimeout(entry.timer);
          entry.reject(new ChromeCdpError('CHROME_CDP_DISCONNECTED', `CDP socket closed for target ${targetId}`));
          conn.pending.delete(id);
        }
        if (this.connections.get(targetId) === conn) {
          this.connections.delete(targetId);
        }
        if (!settled) {
          settled = true;
          reject(new ChromeCdpError('CHROME_CDP_DISCONNECTED', `Failed to open CDP socket for target ${targetId}`));
        }
      };

      ws.addEventListener('close', handleClose);
      ws.addEventListener('error', () => {
        if (!settled) handleClose();
      });
    });
  }

  private sendOnConnection(
    conn: TargetConnection,
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = this.defaultTimeoutMs,
  ): Promise<Record<string, unknown>> {
    if (conn.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new ChromeCdpError('CHROME_CDP_DISCONNECTED', 'CDP WebSocket is not open.'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        conn.pending.delete(id);
        reject(new ChromeCdpError('CDP_TIMEOUT', `CDP command "${method}" timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
      conn.pending.set(id, { resolve, reject, timer });
      try {
        conn.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        conn.pending.delete(id);
        clearTimeout(timer);
        reject(new ChromeCdpError('CHROME_CDP_DISCONNECTED', err instanceof Error ? err.message : String(err)));
      }
    });
  }

  async send(
    port: number,
    targetId: string,
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = this.defaultTimeoutMs,
  ): Promise<Record<string, unknown>> {
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt <= this.maxReconnectAttempts; attempt++) {
      try {
        let conn = this.connections.get(targetId);
        if (!conn || conn.ws.readyState !== WebSocket.OPEN) {
          const targets = await this.listTargets(port);
          const target = targets.find((t) => t.id === targetId);
          if (!target?.webSocketDebuggerUrl) {
            throw new ChromeCdpError('CDP_TARGET_NOT_FOUND', `CDP target "${targetId}" not found.`);
          }
          await this.connectTarget(targetId, target.webSocketDebuggerUrl);
          conn = this.connections.get(targetId);
        }
        if (!conn) throw new ChromeCdpError('CHROME_CDP_DISCONNECTED', 'Unable to establish CDP connection.');
        return await this.sendOnConnection(conn, method, params, timeoutMs);
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        const code = err instanceof ChromeCdpError ? err.code : '';
        if (code !== 'CHROME_CDP_DISCONNECTED' || attempt >= this.maxReconnectAttempts) {
          throw lastErr;
        }
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      }
    }
    throw lastErr ?? new ChromeCdpError('CHROME_CDP_DISCONNECTED', 'CDP request failed.');
  }

  async evaluate<T = unknown>(port: number, targetId: string, expression: string, timeoutMs = 12_000): Promise<T> {
    const res = await this.send(
      port,
      targetId,
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true },
      timeoutMs,
    );
    const exception = res.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
    if (exception) {
      throw new ChromeCdpError('CDP_EVAL_ERROR', exception.exception?.description ?? exception.text ?? 'Evaluation error');
    }
    const result = res.result as { value?: T } | undefined;
    return result?.value as T;
  }

  async navigate(port: number, targetId: string, url: string, timeoutMs = 15_000): Promise<void> {
    await this.send(port, targetId, 'Page.navigate', { url }, timeoutMs);
    await this.waitForLoad(port, targetId, timeoutMs);
  }

  async waitForLoad(port: number, targetId: string, timeoutMs = 15_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const state = await this.evaluate<string>(port, targetId, 'document.readyState', 3_000);
        if (state === 'complete' || state === 'interactive') return true;
      } catch {
        // page may be mid-navigation
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  }

  disconnectTarget(targetId: string): void {
    const conn = this.connections.get(targetId);
    if (!conn) return;
    conn.closedByCaller = true;
    if (conn.heartbeatTimer) clearInterval(conn.heartbeatTimer);
    for (const [id, entry] of conn.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new ChromeCdpError('CDP_ABORTED', 'CDP connection aborted.'));
      conn.pending.delete(id);
    }
    this.connections.delete(targetId);
    try { conn.ws.close(); } catch { /* ignore */ }
  }

  abortAll(reason = 'CDP aborted'): void {
    for (const targetId of [...this.connections.keys()]) {
      const conn = this.connections.get(targetId);
      if (conn) {
        for (const [id, entry] of conn.pending.entries()) {
          clearTimeout(entry.timer);
          entry.reject(new ChromeCdpError('CDP_ABORTED', reason));
          conn.pending.delete(id);
        }
      }
      this.disconnectTarget(targetId);
    }
  }
}
