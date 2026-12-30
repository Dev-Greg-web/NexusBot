const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nexusCompletionToast', {
  openAgent: (payload) => ipcRenderer.invoke('toast:open-agent', payload),
  openTerminal: (payload) => ipcRenderer.invoke('toast:open-terminal', payload),
  dismiss: () => ipcRenderer.invoke('toast:dismiss'),
  setPaused: (paused) => ipcRenderer.invoke('toast:set-paused', Boolean(paused)),
  onShow: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('toast:show', handler);
    return () => ipcRenderer.removeListener('toast:show', handler);
  },
  onHide: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('toast:hide', handler);
    return () => ipcRenderer.removeListener('toast:hide', handler);
  },
});
