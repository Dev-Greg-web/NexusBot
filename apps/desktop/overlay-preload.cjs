const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nexusOverlay', {
  reclaimControl: () => ipcRenderer.invoke('overlay:reclaim-control'),
  emergencyStop: (reason) => ipcRenderer.invoke('overlay:emergency-stop', reason),
  decideControlRequest: (requestId, decision) => ipcRenderer.invoke('overlay:decide-control-request', requestId, decision),
  setHeight: (height) => ipcRenderer.invoke('overlay:set-height', height),
  hideWindow: () => ipcRenderer.invoke('overlay:hide'),
  onProgress: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('overlay:progress', handler);
    return () => ipcRenderer.removeListener('overlay:progress', handler);
  },
  onControlRequest: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('overlay:control-request', handler);
    return () => ipcRenderer.removeListener('overlay:control-request', handler);
  },
  onControlDecision: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('overlay:control-decision', handler);
    return () => ipcRenderer.removeListener('overlay:control-decision', handler);
  },
  onEvent: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('overlay:event', handler);
    return () => ipcRenderer.removeListener('overlay:event', handler);
  },
  onSettings: (cb) => {
    const handler = (_e, settings) => cb(settings);
    ipcRenderer.on('overlay:settings', handler);
    return () => ipcRenderer.removeListener('overlay:settings', handler);
  },
  onReset: (cb) => {
    const handler = (_e, reason) => cb(reason);
    ipcRenderer.on('overlay:reset', handler);
    return () => ipcRenderer.removeListener('overlay:reset', handler);
  },
});
