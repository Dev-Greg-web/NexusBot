'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld('nexusLive', {
  getWsInfo: () => invoke('live:get-ws-info'),
  startSession: (config) => invoke('live:start-session', config),
  stopSession: (reason) => invoke('live:stop-session', reason),
  updateConfig: (patch) => invoke('live:update-config', patch),
  sendText: (text) => invoke('live:send-text', text),
  bargeIn: (reason) => invoke('live:barge-in', reason),
  setConsent: (granted) => invoke('live:set-consent', Boolean(granted)),
  captureVision: (reason) => invoke('live:capture-vision', reason),
  setPrivacyPaused: (paused) => invoke('live:set-privacy-paused', Boolean(paused)),
  handoffToOrchestrator: (payload) => invoke('live:handoff', payload),
  reclaimControl: (reason) => invoke('live:reclaim-control', reason),
  emergencyStop: (reason) => invoke('live:emergency-stop', reason),
  annotate: (annotation) => invoke('live:annotate', annotation),
  clearAnnotations: () => invoke('live:clear-annotations'),
  setInteractive: (interactive) => invoke('live:set-interactive', Boolean(interactive)),
  setHeight: (height) => invoke('live:set-height', Number(height)),
  hideWindow: () => invoke('live:hide'),
  onEvent: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('live:event', handler);
    return () => ipcRenderer.removeListener('live:event', handler);
  },
});
