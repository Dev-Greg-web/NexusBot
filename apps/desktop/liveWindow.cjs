'use strict';

const path = require('node:path');

const LIVE_WIDTH = 332;
const LIVE_HEIGHT = 176;
const LIVE_MIN_WIDTH = 280;
const LIVE_MIN_HEIGHT = 148;
const MARGIN = 12;

function getDisplayForAnchor(screen, anchor) {
  try {
    if (anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y) && typeof screen?.getDisplayNearestPoint === 'function') {
      return screen.getDisplayNearestPoint({ x: Math.round(anchor.x), y: Math.round(anchor.y) });
    }
    return screen?.getPrimaryDisplay?.();
  } catch {
    return null;
  }
}

function computeDefaultBounds(screen, heightOverride, anchor) {
  const widthBase = LIVE_WIDTH;
  const heightBase = Number.isFinite(Number(heightOverride)) ? Math.round(Number(heightOverride)) : LIVE_HEIGHT;
  try {
    const display = getDisplayForAnchor(screen, anchor);
    const area = display?.workArea || { x: 0, y: 0, width: 1440, height: 900 };
    const width = Math.min(widthBase, Math.max(LIVE_MIN_WIDTH, area.width - MARGIN * 2));
    const maxSafeH = Math.max(LIVE_MIN_HEIGHT, area.height - MARGIN * 2);
    const height = Math.min(Math.max(LIVE_MIN_HEIGHT, heightBase), maxSafeH);
    const centerX = anchor && Number.isFinite(anchor.x)
      ? anchor.x + (Number(anchor.width) || 0) / 2
      : area.x + area.width / 2;
    const rawX = Math.round(centerX - width / 2);
    const rawY = anchor && Number.isFinite(anchor.y) ? Math.round(anchor.y) : Math.round(area.y + 8);
    return {
      x: Math.round(Math.min(area.x + Math.max(MARGIN, area.width - width - MARGIN), Math.max(area.x + MARGIN, rawX))),
      y: Math.round(Math.min(area.y + Math.max(MARGIN, area.height - height - MARGIN), Math.max(area.y + MARGIN, rawY))),
      width,
      height,
    };
  } catch {
    return { x: 520, y: 8, width: widthBase, height: heightBase };
  }
}

function isAlive(win) {
  return Boolean(win && (typeof win.isDestroyed !== 'function' || !win.isDestroyed()));
}

function createLiveWindow(opts = {}) {
  const {
    BrowserWindow,
    screen,
    globalShortcut,
    onClosed,
    htmlPath = path.join(__dirname, 'live.html'),
    preloadPath = path.join(__dirname, 'live-preload.cjs'),
  } = opts;

  let win = null;
  let interactive = true;
  let lastAnchor = null;
  let lastHeight = LIVE_HEIGHT;
  let bargeInHotkeyRegistered = false;

  function registerBargeInHotkey() {
    if (!globalShortcut || bargeInHotkeyRegistered) return;
    try {
      const ok = globalShortcut.register('Alt+S', () => {
        if (!isAlive(win)) return;
        send('live:event', { type: 'hotkey.barge_in', reason: 'global_hotkey_alt_s' });
      });
      bargeInHotkeyRegistered = Boolean(ok);
    } catch {
      bargeInHotkeyRegistered = false;
    }
  }

  function unregisterBargeInHotkey() {
    if (!globalShortcut || !bargeInHotkeyRegistered) return;
    try { globalShortcut.unregister('Alt+S'); } catch {}
    bargeInHotkeyRegistered = false;
  }

  function applyIgnoreMouse(ignore) {
    if (!isAlive(win) || typeof win.setIgnoreMouseEvents !== 'function') return;
    interactive = !ignore;
    if (ignore) win.setIgnoreMouseEvents(true, { forward: true });
    else win.setIgnoreMouseEvents(false);
  }

  function showWindow(shouldFocus) {
    if (!isAlive(win)) return;
    if (shouldFocus) {
      win.show?.();
      win.focus?.();
    } else if (typeof win.showInactive === 'function') {
      win.showInactive();
    } else {
      win.show?.();
    }
    send('live:event', { type: 'skydive.enter' });
    registerBargeInHotkey();
  }

  function openOrRestore(openOpts = {}) {
    const shouldFocus = openOpts?.focus !== false;
    if (openOpts?.anchor) lastAnchor = openOpts.anchor;
    if (isAlive(win)) {
      if (typeof win.isMinimized === 'function' && win.isMinimized()) win.restore?.();
      if (openOpts?.anchor && typeof win.setBounds === 'function') {
        win.setBounds(computeDefaultBounds(screen, lastHeight, lastAnchor), false);
      }
      showWindow(shouldFocus);
      return win;
    }

    const bounds = computeDefaultBounds(screen, lastHeight, lastAnchor);
    win = new BrowserWindow({
      ...bounds,
      minWidth: LIVE_MIN_WIDTH,
      minHeight: LIVE_MIN_HEIGHT,
      frame: false,
      transparent: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      focusable: true,
      show: false,
      title: 'NEXUS Live',
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        preload: preloadPath,
      },
    });

    if (typeof win.setAlwaysOnTop === 'function') win.setAlwaysOnTop(true, 'floating');
    if (typeof win.setVisibleOnAllWorkspaces === 'function') win.setVisibleOnAllWorkspaces(true);

    const wc = win.webContents;
    if (wc && typeof wc.on === 'function') {
      wc.on('will-navigate', (event) => { event?.preventDefault?.(); });
    }
    if (wc && typeof wc.setWindowOpenHandler === 'function') {
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    }

    win.once?.('ready-to-show', () => showWindow(shouldFocus));
    win.on?.('closed', () => {
      win = null;
      unregisterBargeInHotkey();
      if (typeof onClosed === 'function') onClosed();
    });
    win.loadFile?.(htmlPath);
    return win;
  }

  function setHeight(nextHeight) {
    if (!isAlive(win) || typeof win.setBounds !== 'function') return false;
    lastHeight = Number.isFinite(Number(nextHeight)) ? Math.round(Number(nextHeight)) : lastHeight;
    win.setBounds(computeDefaultBounds(screen, lastHeight, lastAnchor), false);
    return true;
  }

  function resyncDisplay() {
    if (!isAlive(win) || typeof win.setBounds !== 'function') return false;
    win.setBounds(computeDefaultBounds(screen, lastHeight, lastAnchor), false);
    return true;
  }

  function hide() {
    if (!isAlive(win)) return false;
    unregisterBargeInHotkey();
    win.hide?.();
    return true;
  }

  function close() {
    unregisterBargeInHotkey();
    if (!isAlive(win)) { win = null; return; }
    try { win.close?.(); } finally { win = null; }
  }

  function send(channel, payload) {
    if (!isAlive(win)) return false;
    const wc = win.webContents;
    if (!wc || typeof wc.send !== 'function') return false;
    if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return false;
    wc.send(channel, payload);
    return true;
  }

  return {
    openOrRestore,
    close,
    hide,
    setHeight,
    resyncDisplay,
    setInteractive: (val) => applyIgnoreMouse(!val),
    isInteractive: () => interactive,
    send,
    getWindow: () => (isAlive(win) ? win : null),
    isVisible: () => (isAlive(win) ? (typeof win.isVisible === 'function' ? Boolean(win.isVisible()) : true) : false),
  };
}

module.exports = { createLiveWindow };
