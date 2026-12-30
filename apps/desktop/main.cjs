const { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, Notification, powerMonitor, screen, shell, Tray } = require('electron');
const path = require('node:path');
const { BackendClient } = require('./backendClient.cjs');
const { createPositionStore } = require('./positionStore.cjs');
const { createOverlayController } = require('./overlayController.cjs');
const { createHumanActivityMonitor } = require('./humanActivityMonitor.cjs');
const { registerCompanionIpc } = require('./dockIpc.cjs');
const { buildTrayMenuTemplate } = require('./trayMenu.cjs');
const { createLiveWindow } = require('./liveWindow.cjs');
const { createCompletionToast } = require('./completionToast.cjs');

const FRONTEND_BASE = (process.env.NEXUS_FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
const IDLE_BASE = { width: 280, height: 66 };

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

const DEFAULT_SETTINGS = {
  dockVisible: true, dockPinned: true, autoHide: false, minimizeToTray: true,
  notificationsEnabled: true, notifyOnCompleted: true, notifyOnFailed: true, notifyOnCancelled: true,
  soundEnabled: true, soundVolume: 0.55, completionSound: 'nexus-chime', failureSound: 'soft-alert',
  animationsEnabled: true, startWithWindows: false, autoReconnect: true,
  scale: 1.0, mascotScale: 1.0, opacity: 0.94, glowIntensity: 1.0, showClockInIdle: true, alwaysOnTop: true,
  overlayEnabled: true, overlayBorderEnabled: true, overlayCursorEnabled: true, overlayClickEffectsEnabled: true,
  overlayStatusPanelEnabled: true, overlayTrailIntensity: 0.6, overlayOpacity: 0.92,
};
let dockWin = null; let tray = null; const activeAgentTransitions = new Set();
const client = new BackendClient(); const posStore = createPositionStore(app);
const state = {
  isExpanded: false, connected: false, skydiveOpen: false, reclaimHotkeyAvailable: false, emergencyHotkeyAvailable: false,
  snapshot: { latestSeq: 0, agents: [] }, desktopControl: null, settings: { ...DEFAULT_SETTINGS }, defaultSettings: DEFAULT_SETTINGS,
};
const overlay = createOverlayController({ BrowserWindow, screen, getSettings: () => state.settings, getDesktopControl: () => state.desktopControl });
const completionToast = createCompletionToast({ BrowserWindow, screen });
let lastCompletedTarget = null;
const recentCelebrations = new Map();
let openCompletedHotkeyAvailable = false;

function notifyAgentCompleted({ agentId, agentName, taskId, summary }) {
  const key = agentId || taskId || 'default';
  const now = Date.now();
  if (now - (recentCelebrations.get(key) || 0) < 2500) return;
  recentCelebrations.set(key, now);
  lastCompletedTarget = { agentId, taskId };
  playSound('completed');
  overlay.triggerCompletionFlash(3600);
  completionToast.show({
    agentId,
    agentName: agentName || 'NEXUS Agent',
    taskId,
    summary: summary || '',
    hotkeyLabel: openCompletedHotkeyAvailable ? 'Ctrl+Shift+O' : '',
  });
}
const liveWindow = createLiveWindow({
  BrowserWindow, screen,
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

const TRAY_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="#0b1220"/><circle cx="16" cy="16" r="8" fill="none" stroke="#60a5fa" stroke-width="2.6"/><circle cx="16" cy="16" r="3.2" fill="#e2e8f0"/></svg>`;

function getScale() { return Math.min(2.0, Math.max(0.8, Number(state.settings.scale) || 1.0)); }
function getScaledIdle() {
  const s = getScale(); const ms = Math.min(1.8, Math.max(0.8, Number(state.settings.mascotScale) || 1.0));
  return { width: Math.round(IDLE_BASE.width * s), height: Math.round(IDLE_BASE.height * s) + Math.max(0, Math.round(22 * s * (ms - 1))) };
}
function makeTrayIcon() { return nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(TRAY_ICON_SVG).toString('base64')}`); }
function openNexusLink(agentId, taskId) {
  const url = new URL(FRONTEND_BASE);
  if (typeof agentId === 'string' && agentId.trim()) url.searchParams.set('agent', agentId.trim());
  if (typeof taskId === 'string' && taskId.trim()) url.searchParams.set('task', taskId.trim());
  const href = url.toString();
  if (href.startsWith(`${FRONTEND_BASE}/`) || href === FRONTEND_BASE) void shell.openExternal(href);
}
function clampBounds(x, y, width, height) {
  const rect = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
  const display = screen.getDisplayMatching(rect) || screen.getPrimaryDisplay();
  const area = display.workArea;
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
  const maxW = display.workArea.width - 16;
  const maxH = display.workArea.height - 16;
  const width = Math.min(maxW, Math.max(Math.round(size.width || idle.width), 120));
  const height = Math.min(maxH, Math.max(idle.height, Math.round(size.height || idle.height)));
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
  if (dockWin && !dockWin.isDestroyed()) {
    dockWin.webContents.send('dock:state', {
      connected: state.connected, snapshot: state.snapshot, settings: state.settings, isExpanded: state.isExpanded, skydiveOpen: state.skydiveOpen,
      desktopControl: state.desktopControl
        ? { ...state.desktopControl, reclaimHotkeyAvailable: state.reclaimHotkeyAvailable, emergencyHotkeyAvailable: state.emergencyHotkeyAvailable }
        : state.desktopControl,
    });
  }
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

function handleBackendEvent(evt) {
  const p = evt.payload || {};
  if (evt.type === 'computer.control.requested' && p.request) { overlay.handleControlRequest(p.request); return; }
  if (evt.type === 'computer.control.decision') { overlay.handleControlDecision(p); return; }
  if (evt.type === 'computer.ai_mouse') {
    if (state.desktopControl?.lease) state.desktopControl.lease.aiMouseActive = Boolean(p.active);
    humanMonitor.setAiMouseActive?.(Boolean(p.active));
    return;
  }
  if (evt.type === 'computer.status' && p.status) {
    state.desktopControl = { settings: p.status.settings, lease: p.status.desktopControl };
    overlay.syncFromStatus(p.status);
    humanMonitor.sync();
    pushState();
    return;
  }
  if (evt.type === 'task.phase' || evt.type === 'task.progress' || evt.type === 'task.tool_started' || evt.type === 'task.tool_completed' || evt.type === 'task.tool_failed' || evt.type === 'browser.auth_required' || evt.type === 'browser.auth_resumed' || evt.type === 'desktop.control_acquired' || evt.type === 'desktop.control_reclaimed' || evt.type === 'desktop.control_released') {
    overlay.handleProgressEvent(evt);
    if (evt.type === 'task.tool_started' || evt.type === 'task.tool_completed' || evt.type === 'task.tool_failed') {
      liveWindow.send('live:event', evt);
    }
    if (evt.type === 'desktop.control_acquired' || evt.type === 'desktop.control_reclaimed' || evt.type === 'desktop.control_released') humanMonitor.sync();
  }
  if (evt.type === 'companion.settings.updated' && p.settings) {
    state.settings = { ...DEFAULT_SETTINGS, ...p.settings };
    applyWindowSettings();
    overlay.pushSettings();
    pushState();
    return;
  }
  if (evt.type === 'live.annotation' && p.annotation) { overlay.sendAnnotation?.(p.annotation); liveWindow.send('live:event', evt); return; }
  if (evt.type === 'live.annotations_clear') { overlay.clearAnnotations?.(); liveWindow.send('live:event', evt); return; }
  if (evt.type?.startsWith('live.')) { liveWindow.send('live:event', evt); return; }
  if (evt.type === 'computer.overlay') { overlay.handleOverlayEvent(p); return; }
  if (evt.type === 'computer.emergency_stop') {
    liveWindow.send('live:event', evt);
    if (p.active) {
      overlay.handleOverlayEvent({ action: 'emergency_stop', state: 'STOPPED', windowLabel: p.reason || 'Emergency Stop active', hasCoords: false, status: 'blocked', timestamp: Date.now() });
    } else {
      overlay.setEmergencyStopped(false);
      overlay.handleOverlayEvent({ action: 'session_stopped', state: 'IDLE', hasCoords: false, status: 'verified', timestamp: Date.now() });
    }
  }
  const task = p.task || {};
  const agentId = evt.agentId || task.agentId;
  const taskId = evt.taskId || task.id || '';
  const agent = state.snapshot.agents.find((a) => a.agentId === agentId);
  const agentName = agent?.name || task.agentId || 'NEXUS Agent';
  const taskTitle = typeof task.prompt === 'string' ? task.prompt.slice(0, 80) : 'Background task';

  if (evt.type === 'agent.working' || evt.type === 'agent.thinking' || evt.type === 'task.started') {
    if (agentId) activeAgentTransitions.add(agentId);
  } else if (evt.type === 'agent.completed' || evt.type === 'agent.failed') {
    if (!agentId || activeAgentTransitions.has(agentId)) {
      if (agentId) activeAgentTransitions.delete(agentId);
      if (evt.type === 'agent.failed') playSound('failed');
      else notifyAgentCompleted({ agentId, agentName, taskId, summary: p.step || '' });
    }
  } else if (evt.type === 'task.completed') {
    if (task.agentId) activeAgentTransitions.delete(task.agentId);
    if (state.settings.notificationsEnabled && state.settings.notifyOnCompleted) {
      showTaskNotification(`✓ ${agentName} completed task`, `${taskTitle}\nID: ${taskId}`, agentId, taskId);
    }
    notifyAgentCompleted({ agentId, agentName, taskId, summary: taskTitle });
  } else if (evt.type === 'task.failed' && state.settings.notificationsEnabled && state.settings.notifyOnFailed) {
    showTaskNotification(`✕ ${agentName} task failed`, `${p.safeErrorMessage || p.error || task.lastError || taskTitle}\nID: ${taskId}`, agentId, taskId);
    if (task.agentId) activeAgentTransitions.delete(task.agentId);
    playSound('failed');
  } else if (evt.type === 'task.cancelled' && state.settings.notificationsEnabled && state.settings.notifyOnCancelled) {
    showTaskNotification(`⊘ ${agentName} task cancelled`, `${taskTitle}\nID: ${taskId}`, agentId, taskId);
  }
  scheduleRefreshSnapshot(350);
}

let refreshTimer = null;
function scheduleRefreshSnapshot(delayMs = 350) {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void refreshSnapshot();
  }, delayMs);
}

async function refreshSnapshot() {
  try {
    const [nextSnapshot, cu] = await Promise.all([client.fetchSnapshot(), client.fetchComputerUseStatus().catch(() => null)]);
    state.snapshot = nextSnapshot;
    if (cu?.status) {
      state.desktopControl = { settings: cu.status.settings, lease: cu.status.desktopControl };
      overlay.syncFromStatus(cu.status);
      humanMonitor.sync();
    }
    state.connected = true;
  } catch { state.connected = false; }
  pushState();
}

async function syncSettings() {
  try {
    state.settings = { ...DEFAULT_SETTINGS, ...(await client.fetchSettings()) };
    applyWindowSettings();
    overlay.pushSettings();
  } catch { /* keep last known settings */ }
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
  dockWin.on('close', (e) => {
    if (state.settings.minimizeToTray && !app.isQuiting) { e.preventDefault(); dockWin.hide(); }
  });
}

function createTray() {
  tray = new Tray(makeTrayIcon());
  tray.setToolTip('NEXUS Agent Dock');
  const rebuildMenu = () => {
    tray.setContextMenu(Menu.buildFromTemplate(buildTrayMenuTemplate({
      isDockVisible: Boolean(dockWin?.isVisible()),
      onOpenLive: () => {
        const anchor = dockWin && !dockWin.isDestroyed() ? dockWin.getBounds() : null;
        state.skydiveOpen = true;
        liveWindow.openOrRestore({ focus: false, anchor });
        if (dockWin && !dockWin.isDestroyed()) {
          setTimeout(() => { if (state.skydiveOpen && !dockWin.isDestroyed()) dockWin.hide(); }, 180);
        }
        pushState();
        void client.startLiveSession().catch(() => {});
      },
      onOpenQuickTask: () => { if (dockWin && !dockWin.isDestroyed()) { dockWin.show(); dockWin.webContents.send('dock:toggle-quick-task'); } },
      onToggleDock: () => { if (dockWin?.isVisible()) dockWin.hide(); else dockWin?.show(); rebuildMenu(); },
      onOpenNexus: () => openNexusLink(null, null),
      onQuit: () => { app.isQuiting = true; app.quit(); },
    })));
  };
  tray.on('click', () => { if (dockWin?.isVisible()) dockWin.hide(); else dockWin?.show(); rebuildMenu(); });
  rebuildMenu();
}

registerCompanionIpc({
  ipcMain, app, client, overlay, humanMonitor, liveWindow, completionToast, posStore, clampBounds, getScaledIdle, positionDockWindow,
  applyWindowSettings, openNexusLink, playSound, pushState, getDockWin: () => dockWin, state,
});

const onConnection = (ok) => { state.connected = ok; if (ok) void refreshSnapshot(); else pushState(); };

app.on('second-instance', () => {
  if (!dockWin || dockWin.isDestroyed()) return;
  if (!dockWin.isVisible()) dockWin.show();
  dockWin.focus();
});

app.whenReady().then(async () => {
  if (process.platform === 'win32') app.setAppUserModelId('com.nexus.agentdock');
  posStore.load();
  createDockWindow();
  overlay.ensureWindow();
  createTray();
  screen.on('display-added', () => { overlay.resyncDisplay(); liveWindow.resyncDisplay?.(); completionToast.resyncDisplay(); });
  screen.on('display-removed', () => { overlay.resyncDisplay(); liveWindow.resyncDisplay?.(); completionToast.resyncDisplay(); });
  screen.on('display-metrics-changed', () => { overlay.resyncDisplay(); liveWindow.resyncDisplay?.(); completionToast.resyncDisplay(); });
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
      .then(() => {
        overlay.handleOverlayEvent({ action: 'emergency_stop', state: 'STOPPED', windowLabel: 'Global hotkey Ctrl+Shift+F12', hasCoords: false, status: 'blocked', timestamp: Date.now() });
      })
      .catch((err) => {
        console.warn('[dock] F12 Emergency Stop request failed:', err?.message || err);
        showTaskNotification('NEXUS Emergency Stop FAILED', err?.message || 'Backend unreachable for Ctrl+Shift+F12', null, null);
      });
  });
  if (!state.emergencyHotkeyAvailable) {
    console.warn('[dock] Failed to register global hotkey Ctrl+Shift+F12 (already claimed by OS/another app).');
  }
  openCompletedHotkeyAvailable = globalShortcut.register('CommandOrControl+Shift+O', () => {
    if (!lastCompletedTarget) return;
    completionToast.hideNow();
    openNexusLink(lastCompletedTarget.agentId, lastCompletedTarget.taskId);
  });
  pushState();
  powerMonitor.on('resume', () => { void refreshSnapshot(); client.reconnectNow(handleBackendEvent, onConnection); });
});

app.on('before-quit', () => { if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; } globalShortcut.unregisterAll(); humanMonitor.stop(); posStore.flush(); client.stop(); liveWindow.close(); completionToast.destroy(); overlay.destroy(); });
app.on('window-all-closed', (e) => { if (state.settings.minimizeToTray && !app.isQuiting) e.preventDefault(); });
