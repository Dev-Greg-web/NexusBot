'use strict';

const { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, Notification, powerMonitor, screen, shell, Tray } = require('electron');
const { createCompanionRuntime } = require('./companionRuntime.cjs');
const { buildTrayMenuTemplate } = require('./trayMenu.cjs');

const FRONTEND_BASE = (process.env.NEXUS_FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
const TRAY_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="#0b1220"/><circle cx="16" cy="16" r="8" fill="none" stroke="#60a5fa" stroke-width="2.6"/><circle cx="16" cy="16" r="3.2" fill="#e2e8f0"/></svg>`;

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let tray = null;

const runtime = createCompanionRuntime({
  app, BrowserWindow, globalShortcut, ipcMain, Notification, powerMonitor, screen, shell,
  frontendBase: FRONTEND_BASE,
  isQuitting: () => Boolean(app.isQuiting),
});

function makeTrayIcon() {
  return nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(TRAY_ICON_SVG).toString('base64')}`);
}

function createTray() {
  tray = new Tray(makeTrayIcon());
  tray.setToolTip('NEXUS Agent Dock');
  const rebuildMenu = () => {
    tray.setContextMenu(Menu.buildFromTemplate(buildTrayMenuTemplate({
      isDockVisible: runtime.isDockVisible(),
      onOpenLive: () => runtime.openLive(),
      onOpenQuickTask: () => runtime.openQuickTask(),
      onToggleDock: () => { runtime.toggleDock(); rebuildMenu(); },
      onOpenNexus: () => runtime.openNexusLink(null, null),
      onQuit: () => { app.isQuiting = true; app.quit(); },
    })));
  };
  tray.on('click', () => { runtime.toggleDock(); rebuildMenu(); });
  rebuildMenu();
}

app.on('second-instance', () => {
  const dockWin = runtime.getDockWindow();
  if (!dockWin || dockWin.isDestroyed()) return;
  if (!dockWin.isVisible()) dockWin.show();
  dockWin.focus();
});

app.whenReady().then(async () => {
  if (process.platform === 'win32') app.setAppUserModelId('com.nexus.agentdock');
  createTray();
  await runtime.start();
});

app.on('before-quit', () => { runtime.stop(); });
app.on('window-all-closed', (e) => {
  if (runtime.getState().settings.minimizeToTray && !app.isQuiting) e.preventDefault();
});
