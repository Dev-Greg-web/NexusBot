'use strict';

const { app, BrowserWindow, Menu, Tray, nativeImage, dialog, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { startBundledBackend } = require('./backendLauncher.cjs');
const { createAutoUpdaterController } = require('./autoUpdater.cjs');

let mainWindow = null;
let tray = null;
let backendHandle = null;
let isQuitting = false;
let updaterController = null;

const appRoot = app.isPackaged ? path.join(process.resourcesPath, 'app') : path.resolve(__dirname, '..', '..');
const iconPath = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

function createTray() {
  if (tray) return;
  const img = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  tray = new Tray(img);
  tray.setToolTip('NEXUS');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Otwórz NEXUS', click: () => { mainWindow?.show(); mainWindow?.focus(); } },
    { label: 'Sprawdź aktualizacje', click: () => { mainWindow?.show(); mainWindow?.focus(); void updaterController?.checkForUpdates(true); } },
    { type: 'separator' },
    { label: 'Zakończ', click: () => { isQuitting = true; app.quit(); } },
  ]));
  tray.on('double-click', () => { mainWindow?.show(); mainWindow?.focus(); });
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
    createTray();
    updaterController = createAutoUpdaterController({
      app,
      ipcMain,
      getMainWindow: () => mainWindow,
      stopBackend: () => {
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
