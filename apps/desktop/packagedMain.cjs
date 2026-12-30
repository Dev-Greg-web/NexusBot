'use strict';

const { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, Notification, powerMonitor, screen, shell, Tray, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { startBundledBackend } = require('./backendLauncher.cjs');
const { createAutoUpdaterController } = require('./autoUpdater.cjs');
const { createCompanionRuntime } = require('./companionRuntime.cjs');

let mainWindow = null;
let tray = null;
let backendHandle = null;
let companionRuntime = null;
let isQuitting = false;
let updaterController = null;

const appRoot = app.isPackaged ? path.join(process.resourcesPath, 'app') : path.resolve(__dirname, '..', '..');
const iconPath = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

app.on('second-instance', () => { showMainWindow(); });

function createTray() {
  if (tray) return;
  const img = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  tray = new Tray(img);
  tray.setToolTip('NEXUS');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Pokaż / Ukryj Dock', click: () => { companionRuntime?.toggleDock(); } },
    { label: 'Otwórz NEXUS', click: () => { showMainWindow(); } },
    { label: 'Sprawdź aktualizacje', click: () => { showMainWindow(); void updaterController?.checkForUpdates(true); } },
    { type: 'separator' },
    { label: 'Zakończ', click: () => { isQuitting = true; app.quit(); } },
  ]));
  tray.on('double-click', () => { showMainWindow(); });
}

function createMainWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#0A0A0D',
    title: 'NEXUS',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'updaterPreload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadURL(url);

  mainWindow.on('close', (e) => {
    if (!isQuitting && tray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(async () => {
  try {
    backendHandle = await startBundledBackend({
      appRoot,
      userDataDir: app.getPath('userData'),
      preferredPort: 8787,
    });
    createMainWindow(backendHandle.url);
    companionRuntime = createCompanionRuntime({
      app, BrowserWindow, globalShortcut, ipcMain, Notification, powerMonitor, screen, shell,
      apiHost: '127.0.0.1',
      apiPort: backendHandle.port,
      tokenPath: backendHandle.tokenPath,
      frontendBase: backendHandle.url,
      isQuitting: () => isQuitting,
      onOpenNexus: (href, agentId, taskId) => {
        showMainWindow();
        if ((agentId || taskId) && href && mainWindow && !mainWindow.isDestroyed()) {
          void mainWindow.loadURL(href);
        }
      },
    });
    await companionRuntime.start();
    createTray();
    updaterController = createAutoUpdaterController({
      app,
      ipcMain,
      getMainWindow: () => mainWindow,
      stopBackend: () => {
        companionRuntime?.stop();
        companionRuntime = null;
        if (backendHandle) {
          backendHandle.stop();
          backendHandle = null;
        }
      },
    });
    updaterController.registerIpc();
    updaterController.start({ delayMs: 5000 });
  } catch (err) {
    dialog.showErrorBox('NEXUS — błąd uruchamiania', err instanceof Error ? err.message : String(err));
    isQuitting = true;
    app.quit();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  updaterController?.dispose();
  companionRuntime?.stop();
  companionRuntime = null;
  if (backendHandle) {
    backendHandle.stop();
    backendHandle = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) {
    app.quit();
  }
});
