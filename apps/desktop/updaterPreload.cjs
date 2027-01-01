'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(callback) {
  if (typeof callback !== 'function') return () => {};
  const handler = (_event, state) => callback(state);
  ipcRenderer.on('nexus:update-status', handler);
  return () => ipcRenderer.removeListener('nexus:update-status', handler);
}

contextBridge.exposeInMainWorld('nexusUpdater', {
  getState: () => ipcRenderer.invoke('nexus:update-get-state'),
  check: () => ipcRenderer.invoke('nexus:update-check'),
  download: () => ipcRenderer.invoke('nexus:update-download'),
  install: () => ipcRenderer.invoke('nexus:update-install'),
  onStateChange: subscribe,
  onStatus: subscribe,
});
