'use strict';

const path = require('node:path');
const { BackendClient } = require('./backendClient.cjs');
const { createPositionStore } = require('./positionStore.cjs');
const { createOverlayController } = require('./overlayController.cjs');
const { createHumanActivityMonitor } = require('./humanActivityMonitor.cjs');
const { registerCompanionIpc } = require('./dockIpc.cjs');
const { createLiveWindow } = require('./liveWindow.cjs');
const { createCompletionToast } = require('./completionToast.cjs');
const { DEFAULT_SETTINGS, createBackendEventHandler } = require('./companionEventRouter.cjs');

const IDLE_BASE = { width: 280, height: 66 };

function createCompanionRuntime(opts) {
  const {
    app, BrowserWindow, globalShortcut, ipcMain, Notification, powerMonitor, screen, shell,
    apiHost, apiPort, tokenPath, frontendBase, onOpenNexus, isQuitting = () => false,
  } = opts;
  const baseUrl = String(frontendBase || 'http://localhost:5173').replace(/\/+$/, '');
  const client = new BackendClient({ apiHost, apiPort, tokenPath });
  const posStore = createPositionStore(app);
  const activeAgentTransitions = new Set();
  const recentCelebrations = new Map();
  let dockWin = null;
  let refreshTimer = null;
  let lastCompletedTarget = null;
  let openCompletedHotkeyAvailable = false;
  let started = false;

  const state = {
    isExpanded: false, connected: false, skydiveOpen: false, reclaimHotkeyAvailable: false, emergencyHotkeyAvailable: false,
    snapshot: { latestSeq: 0, agents: [] }, desktopControl: null, settings: { ...DEFAULT_SETTINGS }, defaultSettings: DEFAULT_SETTINGS,
  };

  const overlay = createOverlayController({ BrowserWindow, screen, getSettings: () => state.settings, getDesktopControl: () => state.desktopControl });
  const completionToast = createCompletionToast({ BrowserWindow, screen });

  function getScale() { return Math.min(2.0, Math.max(0.8, Number(state.settings.scale) || 1.0)); }
  function getScaledIdle() {
    const s = getScale();
    const ms = Math.min(1.8, Math.max(0.8, Number(state.settings.mascotScale) || 1.0));
    return { width: Math.round(IDLE_BASE.width * s), height: Math.round(IDLE_BASE.height * s) + Math.max(0, Math.round(22 * s * (ms - 1))) };
  }

  function openNexusLink(agentId, taskId) {
    const url = new URL(baseUrl);
    if (typeof agentId === 'string' && agentId.trim()) url.searchParams.set('agent', agentId.trim());
    if (typeof taskId === 'string' && taskId.trim()) url.searchParams.set('task', taskId.trim());
    const href = url.toString();
    if (typeof onOpenNexus === 'function') {
      onOpenNexus(href, agentId, taskId);
      return;
    }
    if (href.startsWith(`${baseUrl}/`) || href === baseUrl) void shell.openExternal(href);
  }

  function clampBounds(x, y, width, height) {
    const rect = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
    const area = (screen.getDisplayMatching(rect) || screen.getPrimaryDisplay()).workArea;
    return {
      x: Math.round(Math.min(area.x + Math.max(0, area.width - rect.width), Math.max(area.x, rect.x))),
      y: Math.round(Math.min(area.y + Math.max(0, area.height - rect.height), Math.max(area.y, rect.y))),
    };
  }

  function positionDockWindow(size) {
    if (!dockWin || dockWin.isDestroyed()) return;
    const idle = getScaledIdle();
    const saved = posStore.get();
    const current = dockWin.getBounds();
    const display = saved
      ? screen.getDisplayMatching({ x: saved.x, y: saved.y, width: current.width, height: current.height })
      : screen.getPrimaryDisplay();
    const width = Math.min(display.workArea.width - 16, Math.max(Math.round(size.width || idle.width), 120));
    const height = Math.min(display.workArea.height - 16, Math.max(idle.height, Math.round(size.height || idle.height)));
    const rawX = saved ? saved.x : display.workArea.x + (display.workArea.width - width) / 2;
    const rawY = saved ? saved.y : display.workArea.y + 8;
    const clamped = clampBounds(rawX, rawY, width, height);
    dockWin.setBounds({ x: clamped.x, y: clamped.y, width, height }, false);
  }

  function applyWindowSettings() {
    if (!dockWin || dockWin.isDestroyed()) return;
    dockWin.setAlwaysOnTop(state.settings.alwaysOnTop !== false && state.settings.dockPinned !== false, 'floating');
  }

  function pushState() {
    if (!dockWin || dockWin.isDestroyed()) return;
    dockWin.webContents.send('dock:state', {
      connected: state.connected, snapshot: state.snapshot, settings: state.settings,
      isExpanded: state.isExpanded, skydiveOpen: state.skydiveOpen,
      geminiGuide: state.geminiGuide || null,
      desktopControl: state.desktopControl
        ? { ...state.desktopControl, reclaimHotkeyAvailable: state.reclaimHotkeyAvailable, emergencyHotkeyAvailable: state.emergencyHotkeyAvailable }
        : state.desktopControl,
    });
  }

  function playSound(kind) {
    if (!state.settings.soundEnabled || !dockWin || dockWin.isDestroyed()) return;
    const preset = kind === 'failed' ? state.settings.failureSound : state.settings.completionSound;
    if (preset === 'muted') return;
    dockWin.webContents.send('dock:sound', { kind, preset, volume: state.settings.soundVolume });
  }

  function showTaskNotification(title, body, agentId, taskId) {
    const n = new Notification({ title, body, silent: true });
    n.on('click', () => openNexusLink(agentId, taskId));
    n.show();
  }

  function notifyAgentCompleted({ agentId, agentName, taskId, summary }) {
    const key = agentId || taskId || 'default';
    const now = Date.now();
    if (now - (recentCelebrations.get(key) || 0) < 2500) return;
    recentCelebrations.set(key, now);
    lastCompletedTarget = { agentId, taskId };
    playSound('completed');
    overlay.triggerCompletionFlash(3600);
    completionToast.show({
      agentId, agentName: agentName || 'NEXUS Agent', taskId, summary: summary || '',
      hotkeyLabel: openCompletedHotkeyAvailable ? 'Ctrl+Shift+O' : '',
    });
  }

  const liveWindow = createLiveWindow({
    BrowserWindow, screen, globalShortcut,
    onClosed: () => {
      state.skydiveOpen = false;
      if (dockWin && !dockWin.isDestroyed()) { dockWin.showInactive?.(); dockWin.webContents.send('dock:skydive-closed'); }
      pushState();
    },
  });

  const humanMonitor = createHumanActivityMonitor({
    screen,
    getDesktopControl: () => state.desktopControl,
    onCursorUpdate: (x, y) => overlay.updateCursorPosition(x, y),
    onHumanActivity: (payload) => {
      void client.reportHumanActivity(payload)
        .then((res) => { if (res?.status) { state.desktopControl = { settings: res.status.settings, lease: res.status.desktopControl }; overlay.syncFromStatus(res.status); humanMonitor.sync(); pushState(); } })
        .catch((err) => console.warn('[dock] human activity report error:', err?.message || err));
    },
  });

  const handleBackendEvent = createBackendEventHandler({
    state, overlay, humanMonitor, liveWindow, activeAgentTransitions,
    applyWindowSettings, pushState, playSound, showTaskNotification, notifyAgentCompleted, scheduleRefreshSnapshot,
  });

  function scheduleRefreshSnapshot(delayMs = 350) {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => { refreshTimer = null; void refreshSnapshot(); }, delayMs);
  }

  async function refreshSnapshot() {
    try {
      const [nextSnapshot, cu] = await Promise.all([client.fetchSnapshot(), client.fetchComputerUseStatus().catch(() => null)]);
      state.snapshot = nextSnapshot;
      if (cu?.status) { state.desktopControl = { settings: cu.status.settings, lease: cu.status.desktopControl }; overlay.syncFromStatus(cu.status); humanMonitor.sync(); }
      state.connected = true;
    } catch { state.connected = false; }
    pushState();
  }

  async function syncSettings() {
    try { state.settings = { ...DEFAULT_SETTINGS, ...(await client.fetchSettings()) }; applyWindowSettings(); overlay.pushSettings(); } catch { /* keep defaults */ }
  }

  function createDockWindow() {
    const idle = getScaledIdle();
    dockWin = new BrowserWindow({
      width: idle.width, height: idle.height, frame: false, transparent: true, resizable: false, skipTaskbar: true,
      hasShadow: false, alwaysOnTop: true, focusable: true,
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    applyWindowSettings();
    positionDockWindow(idle);
    void dockWin.loadFile(path.join(__dirname, 'dock.html'));
    dockWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    dockWin.webContents.on('will-navigate', (e) => { e.preventDefault(); });
    dockWin.webContents.on('did-finish-load', () => pushState());
    dockWin.on('close', (e) => { if (state.settings.minimizeToTray && !isQuitting()) { e.preventDefault(); dockWin.hide(); } });
    dockWin.on('closed', () => { dockWin = null; });
  }

  registerCompanionIpc({
    ipcMain, app, client, overlay, humanMonitor, liveWindow, completionToast, posStore, clampBounds, getScaledIdle,
    positionDockWindow, applyWindowSettings, openNexusLink, playSound, pushState, getDockWin: () => dockWin, state,
  });

  const onConnection = (ok) => { state.connected = ok; if (ok) void refreshSnapshot(); else pushState(); };
  const onDisplayChange = () => { overlay.resyncDisplay(); liveWindow.resyncDisplay?.(); completionToast.resyncDisplay(); };
  const onResume = () => { void refreshSnapshot(); client.reconnectNow(handleBackendEvent, onConnection); };

  return {
    async start() {
      if (started) return;
      started = true;
      posStore.load();
      createDockWindow();
      overlay.ensureWindow();
      screen.on('display-added', onDisplayChange);
      screen.on('display-removed', onDisplayChange);
      screen.on('display-metrics-changed', onDisplayChange);
      await syncSettings();
      await refreshSnapshot();
      client.startStream(handleBackendEvent, onConnection);
      state.reclaimHotkeyAvailable = globalShortcut.register('CommandOrControl+Shift+F11', () => {
        void client.reclaimDesktopControl('Global hotkey Ctrl+Shift+F11 (Agent Dock)')
          .then((res) => { if (res?.status) state.desktopControl = { settings: res.status.settings, lease: res.status.desktopControl }; pushState(); })
          .catch((err) => console.warn('[dock] F11 reclaim error:', err?.message || err));
      });
      state.emergencyHotkeyAvailable = globalShortcut.register('CommandOrControl+Shift+F12', () => {
        void client.triggerEmergencyStop('Global hotkey Ctrl+Shift+F12 (Agent Dock)')
          .then(() => overlay.handleOverlayEvent({ action: 'emergency_stop', state: 'STOPPED', windowLabel: 'Global hotkey Ctrl+Shift+F12', hasCoords: false, status: 'blocked', timestamp: Date.now() }))
          .catch((err) => { console.warn('[dock] F12 Emergency Stop request failed:', err?.message || err); showTaskNotification('NEXUS Emergency Stop FAILED', err?.message || 'Backend unreachable for Ctrl+Shift+F12', null, null); });
      });
      if (!state.emergencyHotkeyAvailable) console.warn('[dock] Failed to register global hotkey Ctrl+Shift+F12 (already claimed by OS/another app).');
      openCompletedHotkeyAvailable = globalShortcut.register('CommandOrControl+Shift+O', () => {
        if (!lastCompletedTarget) return;
        completionToast.hideNow();
        openNexusLink(lastCompletedTarget.agentId, lastCompletedTarget.taskId);
      });
      pushState();
      powerMonitor.on('resume', onResume);
    },
    stop() {
      if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
      screen.removeListener?.('display-added', onDisplayChange);
      screen.removeListener?.('display-removed', onDisplayChange);
      screen.removeListener?.('display-metrics-changed', onDisplayChange);
      powerMonitor.removeListener?.('resume', onResume);
      globalShortcut.unregisterAll();
      humanMonitor.stop(); posStore.flush(); client.stop(); liveWindow.close(); completionToast.destroy(); overlay.destroy();
      if (dockWin && !dockWin.isDestroyed()) dockWin.destroy();
      dockWin = null; started = false;
    },
    getDockWindow: () => dockWin,
    isDockVisible: () => Boolean(dockWin && !dockWin.isDestroyed() && dockWin.isVisible()),
    toggleDock() {
      if (!dockWin || dockWin.isDestroyed()) { createDockWindow(); return true; }
      if (dockWin.isVisible()) { dockWin.hide(); return false; }
      dockWin.show();
      return true;
    },
    openLive() {
      const anchor = dockWin && !dockWin.isDestroyed() ? dockWin.getBounds() : null;
      state.skydiveOpen = true;
      liveWindow.openOrRestore({ focus: false, anchor });
      if (dockWin && !dockWin.isDestroyed()) setTimeout(() => { if (state.skydiveOpen && !dockWin.isDestroyed()) dockWin.hide(); }, 180);
      pushState();
      void client.startLiveSession().catch(() => {});
    },
    openQuickTask() { if (dockWin && !dockWin.isDestroyed()) { dockWin.show(); dockWin.webContents.send('dock:toggle-quick-task'); } },
    openNexusLink,
    getState: () => state,
  };
}

module.exports = { createCompanionRuntime, DEFAULT_SETTINGS };
