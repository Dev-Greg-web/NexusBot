const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createQuickChatClient } = require('./quickChatClient.cjs');

const DEFAULT_API_HOST = '127.0.0.1';
const DEFAULT_API_PORT = Number(process.env.NEXUS_API_PORT || 8787);
const DEFAULT_TOKEN_PATH = process.env.NEXUS_COMPANION_TOKEN_PATH || path.resolve(__dirname, '..', '..', '.nexus-companion.token');
const SSE_INACTIVITY_MS = 45_000;

function readToken(tokenPath = DEFAULT_TOKEN_PATH) {
  try {
    return fs.existsSync(tokenPath) ? fs.readFileSync(tokenPath, 'utf8').trim() : '';
  } catch {
    return '';
  }
}

function requestJson(method, reqPath, body, opts = {}) {
  const host = opts.apiHost || DEFAULT_API_HOST;
  const port = opts.apiPort || DEFAULT_API_PORT;
  const tokenPath = opts.tokenPath || DEFAULT_TOKEN_PATH;
  return new Promise((resolve, reject) => {
    const token = readToken(tokenPath);
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = { Accept: 'application/json' };
    if (token) headers['x-nexus-token'] = token;
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({ host, port, path: reqPath, method, headers, timeout: 6000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : {}; } catch { json = null; }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          if (json === null) reject(new Error(`Invalid JSON response (HTTP ${res.statusCode})`));
          else resolve(json);
        } else {
          reject(new Error((json && json.error) || `HTTP ${res.statusCode}`));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('Request timed out')); });
    if (payload) req.write(payload);
    req.end();
  });
}

class BackendClient {
  constructor(opts = {}) {
    this.apiHost = opts.apiHost || DEFAULT_API_HOST;
    this.apiPort = opts.apiPort || DEFAULT_API_PORT;
    this.tokenPath = opts.tokenPath || DEFAULT_TOKEN_PATH;
    this.sseInactivityMs = opts.sseInactivityMs || SSE_INACTIVITY_MS;
    this.latestSeq = 0;
    this.seenIds = new Set();
    this.activeReq = null;
    this.reconnectTimer = null;
    this.inactivityTimer = null;
    this.stopped = true;
    this.retryMs = 1500;
    this.quickClient = createQuickChatClient({
      getHost: () => this.apiHost,
      getPort: () => this.apiPort,
      readToken: () => readToken(this.tokenPath),
      requestJson: (m, p, b) => this._req(m, p, b),
    });
  }

  _req(method, reqPath, body) {
    return requestJson(method, reqPath, body, { apiHost: this.apiHost, apiPort: this.apiPort, tokenPath: this.tokenPath });
  }

  async fetchSnapshot() {
    const snap = await this._req('GET', '/api/activity/snapshot');
    if (typeof snap.latestSeq === 'number') this.latestSeq = Math.max(this.latestSeq, snap.latestSeq);
    return snap;
  }

  async fetchComputerUseStatus() { return this._req('GET', '/api/computer-use/status?includeScreenshot=0'); }
  async setDesktopControlMode(desktopControlMode) { return this._req('PUT', '/api/computer-use/settings', { desktopControlMode }); }
  async fetchSettings() { return (await this._req('GET', '/api/companion/settings')).settings; }
  async saveSettings(patch) { return (await this._req('PUT', '/api/companion/settings', patch)).settings; }

  fetchQuickTargets() { return this.quickClient.fetchQuickTargets(); }
  startQuickChat(opts) { return this.quickClient.startQuickChat(opts); }
  abortQuickChat(requestId) { return this.quickClient.abortQuickChat(requestId); }

  markSeen(id) {
    if (!id) return false;
    if (this.seenIds.has(id)) return true;
    this.seenIds.add(id);
    if (this.seenIds.size > 600) {
      const first = this.seenIds.values().next().value;
      if (first) this.seenIds.delete(first);
    }
    return false;
  }

  _clearInactivity() {
    if (this.inactivityTimer) { clearTimeout(this.inactivityTimer); this.inactivityTimer = null; }
  }

  _resetInactivity(req, onEvent, onConnection) {
    this._clearInactivity();
    this.inactivityTimer = setTimeout(() => {
      if (this.activeReq !== req || this.stopped) return;
      this.activeReq = null;
      req.destroy();
      onConnection(false);
      this._scheduleReconnect(onEvent, onConnection);
    }, this.sseInactivityMs);
    this.inactivityTimer.unref?.();
  }

  startStream(onEvent, onConnection) {
    this.stopped = false;
    this._connect(onEvent, onConnection);
  }

  reconnectNow(onEvent, onConnection) {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this._clearInactivity();
    const old = this.activeReq;
    this.activeReq = null;
    if (old) old.destroy();
    this.retryMs = 1500;
    if (!this.stopped) this._connect(onEvent, onConnection);
  }

  _connect(onEvent, onConnection) {
    if (this.stopped) return;
    const token = readToken(this.tokenPath);
    const headers = { Accept: 'text/event-stream' };
    if (token) headers['x-nexus-token'] = token;
    if (this.latestSeq > 0) headers['Last-Event-ID'] = String(this.latestSeq);

    const req = http.request(
      { host: this.apiHost, port: this.apiPort, path: `/api/stream?sinceSeq=${this.latestSeq}`, method: 'GET', headers },
      (res) => {
        if (this.activeReq !== req) { res.resume(); return; }
        if (res.statusCode !== 200) {
          onConnection(false);
          res.resume();
          this._clearInactivity();
          this._scheduleReconnect(onEvent, onConnection);
          return;
        }
        this.retryMs = 1500;
        onConnection(true);
        this._resetInactivity(req, onEvent, onConnection);
        let buffer = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (this.activeReq !== req) return;
          this._resetInactivity(req, onEvent, onConnection);
          buffer += chunk;
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const dataLine = frame.split(/\r?\n/).find((l) => l.startsWith('data:'));
            if (!dataLine) continue;
            try {
              const evt = JSON.parse(dataLine.slice(5).trim());
              if (evt.type === 'stream.ready') {
                if (typeof evt.latestSeq === 'number') this.latestSeq = Math.max(this.latestSeq, evt.latestSeq);
                continue;
              }
              if (typeof evt.seq === 'number') this.latestSeq = Math.max(this.latestSeq, evt.seq);
              if (evt.id && this.markSeen(evt.id)) continue;
              onEvent(evt);
            } catch { /* Ignore malformed SSE frame */ }
          }
        });
        res.on('end', () => {
          if (this.activeReq !== req) return;
          this.activeReq = null;
          this._clearInactivity();
          onConnection(false);
          this._scheduleReconnect(onEvent, onConnection);
        });
      },
    );

    req.on('error', () => {
      if (this.activeReq !== req) return;
      this.activeReq = null;
      this._clearInactivity();
      onConnection(false);
      this._scheduleReconnect(onEvent, onConnection);
    });
    this.activeReq = req;
    req.end();
  }

  _scheduleReconnect(onEvent, onConnection) {
    if (this.stopped || this.reconnectTimer) return;
    const delay = this.retryMs;
    this.retryMs = Math.min(15000, Math.round(this.retryMs * 1.6));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._connect(onEvent, onConnection);
    }, delay);
    this.reconnectTimer.unref?.();
  }

  async triggerEmergencyStop(reason) { return this._req('POST', '/api/computer-use/emergency-stop', { reason }); }
  async reclaimDesktopControl(reason) { return this._req('POST', '/api/computer-use/desktop-control/reclaim', { reason }); }
  async reportHumanActivity(payload) { return this._req('POST', '/api/computer-use/desktop-control/human-activity', payload); }
  async resolveDesktopControlRequest(requestId, decision) {
    return this._req('POST', `/api/computer-use/desktop-control/requests/${encodeURIComponent(requestId)}/decision`, { decision });
  }
  async getLiveStatus() { return this._req('GET', '/api/live/status'); }
  async startLiveSession(config) { return this._req('POST', '/api/live/session/start', { config }); }
  async stopLiveSession(reason) { return this._req('POST', '/api/live/session/stop', { reason }); }
  async updateLiveConfig(patch) { return this._req('PUT', '/api/live/config', patch); }
  async sendLiveText(text) { return this._req('POST', '/api/live/text', { text }); }
  async liveBargeIn(reason) { return this._req('POST', '/api/live/barge-in', { reason }); }
  async setLiveConsent(granted) { return this._req('POST', '/api/live/consent', { granted: Boolean(granted) }); }
  async handoffLiveTask(payload) { return this._req('POST', '/api/live/handoff', payload); }
  async sendLiveAnnotation(annotation) { return this._req('POST', '/api/live/annotate', { annotation }); }
  async clearLiveAnnotations() { return this._req('POST', '/api/live/annotations/clear', {}); }
  getLiveWsInfo() {
    const token = readToken(this.tokenPath);
    const base = `ws://${this.apiHost}:${this.apiPort}/api/live/ws`;
    return {
      url: token ? `${base}?token=${encodeURIComponent(token)}` : base,
      token: token || undefined,
      connected: Boolean(token),
    };
  }

  stop() {
    this.stopped = true;
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this._clearInactivity();
    const old = this.activeReq;
    this.activeReq = null;
    if (old) old.destroy();
  }
}

module.exports = { BackendClient };
