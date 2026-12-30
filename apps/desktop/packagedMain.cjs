'use strict';

const { app, BrowserWindow, Menu, Tray, nativeImage, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { startBundledBackend } = require('./backendLauncher.cjs');

let mainWindow = null;
let tray = null;
let backendHandle = null;
let isQuitting = false;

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
  } catch (err) {
    dialog.showErrorBox('NEXUS — błąd uruchamiania', err instanceof Error ? err.message : String(err));
    isQuitting = true;
    app.quit();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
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
