const path = require('node:path');
const { sendWhenReady } = require('./overlayWindows.cjs');

const TOAST_WIDTH = 440;
const TOAST_HEIGHT = 76;
const TOP_OFFSET_PX = 64;
const DEFAULT_DURATION_MS = 6500;

function createCompletionToast({ BrowserWindow, screen }) {
  let toastWin = null;
  let hideTimer = null;
  let remainingMs = DEFAULT_DURATION_MS;
  let startedAt = 0;

  function clearTimer() {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  }

  function positionTopCenter() {
    if (!toastWin || toastWin.isDestroyed()) return;
    const area = screen.getPrimaryDisplay().workArea;
    const width = Math.min(TOAST_WIDTH, Math.max(300, area.width - 24));
    const x = Math.round(area.x + (area.width - width) / 2);
    const y = Math.round(area.y + TOP_OFFSET_PX);
    toastWin.setBounds({ x, y, width, height: TOAST_HEIGHT }, false);
  }

  function ensureWindow() {
    if (toastWin && !toastWin.isDestroyed()) return toastWin;
    const area = screen.getPrimaryDisplay().workArea;
    const width = Math.min(TOAST_WIDTH, Math.max(300, area.width - 24));
    toastWin = new BrowserWindow({
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.round(area.y + TOP_OFFSET_PX),
      width, height: TOAST_HEIGHT,
      frame: false, transparent: true, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
      hasShadow: false, focusable: false, alwaysOnTop: true, show: false,
      webPreferences: {
        preload: path.join(__dirname, 'completion-toast-preload.cjs'),
        contextIsolation: true, nodeIntegration: false, sandbox: true,
      },
    });
    toastWin.setAlwaysOnTop(true, 'floating');
    toastWin.setVisibleOnAllWorkspaces(true);
    toastWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    toastWin.webContents.on('will-navigate', (e) => e.preventDefault());
    void toastWin.loadFile(path.join(__dirname, 'completion-toast.html'));
    return toastWin;
  }

  function scheduleHide(ms) {
    clearTimer();
    remainingMs = Math.max(1200, ms);
    startedAt = Date.now();
    hideTimer = setTimeout(() => { hideNow(); }, remainingMs);
    hideTimer.unref?.();
  }

  function show(payload, durationMs = DEFAULT_DURATION_MS) {
    const win = ensureWindow();
    if (!win || win.isDestroyed()) return;
    positionTopCenter();
    sendWhenReady(win, 'toast:show', payload);
    if (!win.isVisible()) win.showInactive();
    scheduleHide(durationMs);
  }

  function setPaused(paused) {
    if (!toastWin || toastWin.isDestroyed() || !toastWin.isVisible()) return;
    if (paused) {
      if (hideTimer) {
        remainingMs = Math.max(1500, remainingMs - (Date.now() - startedAt));
        clearTimer();
      }
    } else {
      scheduleHide(remainingMs);
    }
  }

  function hideNow() {
    clearTimer();
    if (toastWin && !toastWin.isDestroyed()) {
      sendWhenReady(toastWin, 'toast:hide', {});
      if (toastWin.isVisible()) toastWin.hide();
    }
  }

  function destroy() {
    clearTimer();
    if (toastWin && !toastWin.isDestroyed()) toastWin.destroy();
    toastWin = null;
  }

  return {
    getWindow: () => toastWin,
    show,
    setPaused,
    hideNow,
    resyncDisplay: positionTopCenter,
    destroy,
  };
}

module.exports = { createCompletionToast };
