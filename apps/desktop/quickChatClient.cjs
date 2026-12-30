const http = require('node:http');

function createQuickChatClient({ getHost, getPort, readToken, requestJson }) {
  const activeStreams = new Map();

  async function fetchQuickTargets() {
    const [modelsRes, agentsRes] = await Promise.allSettled([
      requestJson('GET', '/api/models'),
      requestJson('GET', '/api/agents'),
    ]);
    const rawModels = modelsRes.status === 'fulfilled' && Array.isArray(modelsRes.value?.models)
      ? modelsRes.value.models
      : [];
    const models = rawModels
      .filter((m) => m && m.id && m.available !== false)
      .map((m) => ({
        provider: m.provider,
        id: m.id,
        displayName: m.displayName || m.id,
        isFree: Boolean(m.isFree),
      }));

    let agents = [];
    if (agentsRes.status === 'fulfilled') {
      const val = agentsRes.value;
      const list = Array.isArray(val) ? val : (Array.isArray(val?.agents) ? val.agents : []);
      agents = list.map((a) => ({
        agentId: a.id || a.agentId,
        name: a.name || a.id,
        icon: a.icon,
        avatarColor: a.avatarColor,
        aiConfig: a.aiConfig || null,
      })).filter((a) => a.agentId);
    }
    return { models, agents };
  }

  function abortQuickChat(requestId) {
    const req = activeStreams.get(requestId);
    if (!req) return false;
    activeStreams.delete(requestId);
    req.destroy();
    return true;
  }

  function startQuickChat({ requestId, botId, botName, primary, mode, prompt, onEvent }) {
    const id = requestId || `q-${Date.now()}`;
    if (activeStreams.has(id)) abortQuickChat(id);

    return new Promise((resolve, reject) => {
      const token = readToken();
      const bodyObj = {
        botId,
        botName: botName || botId || 'Bot',
        mode: mode || (primary ? 'manual' : 'auto_fallback'),
        messages: [{ role: 'user', content: prompt }],
      };
      if (primary && primary.provider && primary.modelId) bodyObj.primary = primary;

      const payload = JSON.stringify(bodyObj);
      const headers = {
        Accept: 'text/event-stream',
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      };
      if (token) headers['x-nexus-token'] = token;

      let settled = false;
      const emit = (ev) => { try { onEvent?.(ev); } catch { /* ignore */ } };

      const req = http.request(
        { host: getHost(), port: getPort(), path: '/api/chat', method: 'POST', headers, timeout: 90_000 },
        (res) => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
              activeStreams.delete(id);
              const msg = `Quick chat failed (HTTP ${res.statusCode})`;
              emit({ type: 'error', message: msg });
              if (!settled) { settled = true; reject(new Error(msg)); }
            });
            return;
          }

          if (!settled) { settled = true; resolve({ requestId: id }); }

          let buf = '';
          let sawDoneOrError = false;
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            buf += chunk;
            const frames = buf.split(/\r?\n\r?\n/);
            buf = frames.pop() || '';
            for (const frame of frames) {
              const line = frame.split(/\r?\n/).find((l) => l.startsWith('data:'));
              if (!line) continue;
              try {
                const evt = JSON.parse(line.slice(5).trim());
                if (evt.type === 'done' || evt.type === 'error') sawDoneOrError = true;
                emit(evt);
              } catch { /* ignore malformed SSE chunk */ }
            }
          });
          res.on('end', () => {
            activeStreams.delete(id);
            if (!sawDoneOrError) emit({ type: 'done', finishReason: 'stop' });
          });
        },
      );

      activeStreams.set(id, req);
      req.on('error', (err) => {
        activeStreams.delete(id);
        const msg = err?.message || 'Quick chat connection error';
        emit({ type: 'error', message: msg });
        if (!settled) { settled = true; reject(err); }
      });
      req.on('timeout', () => {
        req.destroy(new Error('Quick chat timed out'));
      });
      req.write(payload);
      req.end();
    });
  }

  return { fetchQuickTargets, startQuickChat, abortQuickChat };
}

module.exports = { createQuickChatClient };
