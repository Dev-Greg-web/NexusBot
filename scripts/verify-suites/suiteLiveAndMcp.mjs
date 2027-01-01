import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';
import { apiFetchJson, sleep } from './helpers.mjs';

function runLiveWsTest(localUrl, localPort, tmpDir) {
  const tokenPath = path.join(tmpDir, 'companion.token');
  const token = existsSync(tokenPath) ? readFileSync(tokenPath, 'utf8').trim() : '';
  const wsUrl = localUrl.replace(/^http/, 'ws') + '/api/live/ws';
  const headers = token ? { 'x-nexus-token': token } : {};

  return new Promise((resolve) => {
    const events = [];
    let got36 = false;
    let settled = false;
    const finish = (ok, detail) => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch { /* ignore */ }
      resolve({ ok, detail, events: events.length });
    };

    const ws = new WebSocket(wsUrl, {
      headers: {
        ...headers,
        Origin: `http://127.0.0.1:${localPort}`,
      },
    });
    const timer = setTimeout(() => finish(got36, `timeout; got36=${got36}, msgs=${events.join(',')}`), 9000);

    ws.on('error', (err) => {
      clearTimeout(timer);
      finish(false, `ws error: ${err.message}`);
    });

    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'session.start', config: { costPolicyMode: 'FREE_ONLY', localStt: true, localTts: false } }));
      setTimeout(() => {
        ws.send(JSON.stringify({ type: 'input.text', text: 'Ile to 15% z 240?' }));
      }, 400);
    });

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString('utf8')); } catch { return; }
      events.push(msg.type || 'unknown');
      const serialized = JSON.stringify(msg);
      if (/\b36\b/.test(serialized) && (msg.type === 'transcript.delta' || msg.type === 'transcript.entry' || msg.type === 'assistant.text' || msg.type === 'transcript')) {
        got36 = true;
        ws.send(JSON.stringify({ type: 'barge_in' }));
        setTimeout(() => {
          ws.send(JSON.stringify({ type: 'session.stop' }));
          clearTimeout(timer);
          finish(true, `WS session+offline("36")+barge_in+stop OK (${events.length} zdarzeń)`);
        }, 250);
      }
    });

    ws.on('close', (code) => {
      if (!settled) {
        clearTimeout(timer);
        finish(got36, `ws closed(${code}); got36=${got36}, msgs=${events.slice(0, 8).join(',')}`);
      }
    });
  });
}

export async function runSuiteLiveAndMcp({ browser, page, localUrl, localPort, tmpDir, record, pageErrors }) {
  // 1. /api/live/status
  const statusRes = await apiFetchJson(page, '/api/live/status');
  record('[Live] Status /api/live/status', statusRes.status === 200, `status=${statusRes.status}`);

  // 2. Skydive live.html render (0 pageerror)
  const liveHtmlPath = path.join(process.cwd(), 'apps', 'desktop', 'live.html');
  if (existsSync(liveHtmlPath)) {
    const livePage = await (await browser.newContext({ viewport: { width: 420, height: 680 } })).newPage();
    const liveErrors = [];
    livePage.on('pageerror', (err) => liveErrors.push(err.message));
    await livePage.goto(pathToFileURL(liveHtmlPath).href, { waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => {});
    await sleep(400);
    await livePage.close().catch(() => {});
    record('[Live] Widok apps/desktop/live.html', liveErrors.length === 0, liveErrors.length === 0 ? '0 pageerror' : liveErrors[0]);
  } else {
    record('[Live] Widok apps/desktop/live.html', false, 'brak pliku live.html');
  }

  // 3. Prawdziwy WebSocket /api/live/ws + offline math + barge_in + stop
  const wsResult = await runLiveWsTest(localUrl, localPort, tmpDir);
  record('[Live] WebSocket offline ("15% z 240" → 36) + barge_in', wsResult.ok, wsResult.detail);

  // 4. Konektory MCP CRUD + walidacja
  const listRes = await apiFetchJson(page, '/api/connectors');
  const badRes = await apiFetchJson(page, '/api/connectors', {
    method: 'POST',
    body: JSON.stringify({ name: 'Bad SSRF Connector', kind: 'rest_api', config: { baseUrl: 'http://127.0.0.1:9999' } }),
  });
  const createRes = await apiFetchJson(page, '/api/connectors', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Verify Test REST',
      description: 'Tymczasowy konektor E2E',
      kind: 'rest_api',
      enabled: false,
      config: { baseUrl: 'https://example.com/api' },
    }),
  });
  const connId = createRes.json?.connector?.id;
  const updRes = connId
    ? await apiFetchJson(page, `/api/connectors/${encodeURIComponent(connId)}`, {
        method: 'PUT',
        body: JSON.stringify({ description: 'Zaktualizowany konektor E2E' }),
      })
    : { status: 0 };
  const delRes = connId
    ? await apiFetchJson(page, `/api/connectors/${encodeURIComponent(connId)}`, { method: 'DELETE' })
    : { status: 0 };
  const mcpOk = listRes.status === 200 && badRes.status === 400 && createRes.status === 201 && updRes.status === 200 && delRes.status === 200;
  record(
    '[MCP] Konektory CRUD + walidacja SSRF',
    mcpOk,
    `GET=${listRes.status}, badSSRF=${badRes.status}, POST=${createRes.status}, PUT=${updRes.status}, DEL=${delRes.status}`,
  );

  // 5. Statusy integracji i custom providers
  const oauthRes = await apiFetchJson(page, '/api/integrations/oauth/status');
  const mediaStatusRes = await apiFetchJson(page, '/api/integrations/media-status');
  const customRes = await apiFetchJson(page, '/api/providers/custom');
  record(
    '[MCP] Statusy integracji & custom providers',
    oauthRes.status === 200 && mediaStatusRes.status === 200 && customRes.status === 200,
    `oauth=${oauthRes.status}, media=${mediaStatusRes.status}, custom=${customRes.status}, pageErrors=${pageErrors.length}`,
  );
}
