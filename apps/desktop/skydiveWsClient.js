(function (globalScope) {
  'use strict';

  // Explicit transport states: 'connecting' | 'ws_connected' | 'ws_reconnecting' | 'ipc_fallback' | 'disconnected'
  function createSkydiveWsClient({ getWsInfo, onEvent, onStatus }) {
    let ws = null;
    let reconnectTimer = null;
    let retryMs = 1500;
    let closed = false;
    let currentStatus = 'disconnected';
    let ipcNotified = false;

    function setStatus(next, detail) {
      if (currentStatus === next && !detail) return;
      currentStatus = next;
      onStatus?.(next, detail || '');
    }

    function scheduleReconnect() {
      if (closed || reconnectTimer) return;
      const delay = retryMs;
      retryMs = Math.min(12000, Math.round(retryMs * 1.6));
      setStatus(ipcNotified ? 'ipc_fallback' : 'ws_reconnecting');
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, delay);
    }

    async function connect() {
      if (closed || typeof getWsInfo !== 'function') return;
      if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
      setStatus(ipcNotified ? 'ipc_fallback' : 'connecting');
      try {
        const info = await getWsInfo();
        const url = info?.wsUrl || info?.url;
        if (!url) {
          ipcNotified = true;
          setStatus('ipc_fallback', 'Brak adresu WS — aktywny fallback IPC.');
          scheduleReconnect();
          return;
        }
        const socket = new WebSocket(url);
        ws = socket;
        socket.onopen = () => {
          if (ws !== socket) { try { socket.close(); } catch { /* ignore */ } return; }
          if (info?.token) {
            try { socket.send(JSON.stringify({ type: 'auth', token: info.token })); } catch { /* ignore */ }
          }
          retryMs = 1500;
          ipcNotified = false;
          setStatus('ws_connected');
        };
        socket.onmessage = (e) => {
          if (ws !== socket) return;
          try { onEvent?.(JSON.parse(e.data)); } catch { /* ignore malformed frame */ }
        };
        socket.onerror = () => {
          if (ws !== socket) return;
          if (!ipcNotified) {
            ipcNotified = true;
            setStatus('ipc_fallback', 'WS niedostępny — aktywny fallback IPC.');
          }
        };
        socket.onclose = () => {
          if (ws === socket) ws = null;
          if (closed) { setStatus('disconnected'); return; }
          scheduleReconnect();
        };
      } catch {
        ipcNotified = true;
        setStatus('ipc_fallback', 'WS niedostępny — aktywny fallback IPC.');
        scheduleReconnect();
      }
    }

    function send(payload) {
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify(payload));
        return true;
      }
      return false;
    }

    function pause() {
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      if (ws) {
        const prev = ws;
        ws = null;
        try { prev.close(); } catch { /* ignore */ }
      }
      setStatus('disconnected');
    }

    function dispose() {
      closed = true;
      pause();
    }

    return { connect, send, pause, dispose, getStatus: () => currentStatus };
  }

  globalScope.nexusSkydiveWs = { createSkydiveWsClient };
})(typeof window !== 'undefined' ? window : globalThis);
