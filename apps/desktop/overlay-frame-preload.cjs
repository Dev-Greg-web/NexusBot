const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nexusOverlayFrame', {
  onState: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('overlay-frame:state', handler);
    return () => ipcRenderer.removeListener('overlay-frame:state', handler);
  },
  onCursor: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('overlay-frame:cursor', handler);
    return () => ipcRenderer.removeListener('overlay-frame:cursor', handler);
  },
  onAnnotation: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('overlay-frame:annotation', handler);
    return () => ipcRenderer.removeListener('overlay-frame:annotation', handler);
  },
  onClearAnnotations: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('overlay-frame:clear-annotations', handler);
    return () => ipcRenderer.removeListener('overlay-frame:clear-annotations', handler);
  },
});
