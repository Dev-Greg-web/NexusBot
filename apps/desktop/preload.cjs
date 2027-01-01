const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nexusDock', {
  setExpanded: (expanded) => ipcRenderer.invoke('dock:set-expanded', Boolean(expanded)),
  setDesktopControlMode: (mode) => ipcRenderer.invoke('dock:set-desktop-control', mode),
  reclaimDesktopControl: () => ipcRenderer.invoke('dock:reclaim-desktop-control'),
  setMode: (payload) => ipcRenderer.invoke('dock:set-mode', payload),
  setPosition: (pos) => ipcRenderer.invoke('dock:set-position', pos),
  getPosition: () => ipcRenderer.invoke('dock:get-position'),
  openDeepLink: (payload) => ipcRenderer.invoke('dock:open-link', payload),
  openLive: () => ipcRenderer.invoke('dock:open-live'),
  getQuickTargets: () => ipcRenderer.invoke('dock:quick-targets'),
  sendQuickCommand: (payload) => ipcRenderer.invoke('dock:quick-command', payload),
  abortQuickCommand: (requestId) => ipcRenderer.invoke('dock:quick-abort', requestId),
  onQuickStream: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('dock:quick-stream', handler);
    return () => ipcRenderer.removeListener('dock:quick-stream', handler);
  },
  onToggleQuickTask: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('dock:toggle-quick-task', handler);
    return () => ipcRenderer.removeListener('dock:toggle-quick-task', handler);
  },
  onSkydiveClosed: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('dock:skydive-closed', handler);
    return () => ipcRenderer.removeListener('dock:skydive-closed', handler);
  },
  getState: () => ipcRenderer.invoke('dock:get-state'),
  saveSettings: (patch) => ipcRenderer.invoke('dock:save-settings', patch),
  hideToTray: () => ipcRenderer.invoke('dock:hide'),
  testSound: (kind) => ipcRenderer.invoke('dock:test-sound', kind),
  onStateUpdate: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('dock:state', handler);
    return () => ipcRenderer.removeListener('dock:state', handler);
  },
  onPlaySound: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('dock:sound', handler);
    return () => ipcRenderer.removeListener('dock:sound', handler);
  },
  geminiGuideAction: (payload) => ipcRenderer.invoke('dock:gemini-guide-action', payload),
});
