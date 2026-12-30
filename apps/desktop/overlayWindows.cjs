const path = require('node:path');

function sendWhenReady(win, channel, payload) {
  if (!win || win.isDestroyed()) return;
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) win.webContents.send(channel, payload);
    });
  } else {
    win.webContents.send(channel, payload);
  }
}

function positionOnDisplay(win, display, requestedHeight = 148) {
  if (!win || win.isDestroyed() || !display) return;
  const area = display.workArea;
  const width = Math.min(440, Math.max(320, area.width - 16));
  const height = Math.min(area.height - 16, Math.max(98, Math.min(280, Math.round(requestedHeight))));
  win.setBounds({ x: Math.round(area.x + area.width - width - 8), y: Math.round(area.y + 8), width, height }, false);
}

function positionFrameOnDisplay(win, display) {
  if (!win || win.isDestroyed() || !display) return;
  win.setBounds(display.bounds, false);
}

function getDisplayForCursor(screen, x, y) {
  if (typeof x === 'number' && typeof y === 'number' && typeof screen.getDisplayNearestPoint === 'function') {
    return screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) });
  }
  return screen.getPrimaryDisplay();
}

function createOverlayWindow({ BrowserWindow, screen, onDidFinishLoad }) {
  const primary = screen.getPrimaryDisplay();
  const width = Math.min(440, Math.max(320, primary.workArea.width - 16));
  const win = new BrowserWindow({
    x: Math.round(primary.workArea.x + primary.workArea.width - width - 8),
    y: Math.round(primary.workArea.y + 8),
    width, height: 148, frame: false, transparent: true, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
    hasShadow: false, focusable: false, alwaysOnTop: true, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'overlay-preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  win.setIgnoreMouseEvents(false);
  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => { e.preventDefault(); });
  win.webContents.on('did-finish-load', onDidFinishLoad);
  void win.loadFile(path.join(__dirname, 'overlay.html'));
  return win;
}

function createFrameWindow({ BrowserWindow, screen, onDidFinishLoad }) {
  const primary = screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    x: primary.bounds.x,
    y: primary.bounds.y,
    width: primary.bounds.width,
    height: primary.bounds.height,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'overlay-frame-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => { e.preventDefault(); });
  win.webContents.on('did-finish-load', onDidFinishLoad);
  void win.loadFile(path.join(__dirname, 'overlay-frame.html'));
  return win;
}

module.exports = {
  sendWhenReady,
  positionOnDisplay,
  positionFrameOnDisplay,
  getDisplayForCursor,
  createOverlayWindow,
  createFrameWindow,
};
