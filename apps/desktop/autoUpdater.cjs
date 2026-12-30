'use strict';

const { EventEmitter } = require('node:events');

function formatUpdateError(err) {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  if (/\b404\b|latest\.yml|cannot find/i.test(raw)) {
    return 'Brak opublikowanego pliku latest.yml w GitHub Releases.';
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET|network/i.test(raw)) {
    return 'Brak połączenia z internetem podczas sprawdzania aktualizacji.';
  }
  return raw.slice(0, 180);
}

function loadDefaultUpdater() {
  return require('electron-updater').autoUpdater;
}

function createAutoUpdaterController(opts = {}) {
  const app = opts.app;
  const getMainWindow = opts.getMainWindow ?? (() => null);
  const stopBackend = opts.stopBackend ?? (() => {});
  const ipcMain = opts.ipcMain ?? null;
  const env = opts.env ?? process.env;
  const logger = opts.logger ?? console;
  const isEnabled = Boolean(app && app.isPackaged) && String(env.NEXUS_RUNTIME_MODE ?? '').trim().toLowerCase() !== 'cloud';

  let state = {
    enabled: isEnabled,
    status: 'idle',
    version: null,
    percent: 0,
    manual: false,
    message: null,
  };
  let timer = null;
  let ipcRegistered = false;
  let updater = null;

  const emitState = (patch) => {
    state = { ...state, ...patch };
    const win = getMainWindow();
    if (win && !win.isDestroyed?.() && win.webContents && !win.webContents.isDestroyed?.()) {
      try {
        win.webContents.send('nexus:update-status', { ...state });
      } catch {
        // Ignore send errors during window teardown
      }
    }
  };

  const getUpdater = () => {
    if (!isEnabled) return null;
    if (updater) return updater;
    const instance = opts.updater ?? loadDefaultUpdater();
    if (!instance) return null;

    instance.autoDownload = false;
    instance.autoInstallOnAppQuit = false;
    instance.allowPrerelease = false;
    // Unsigned NSIS builds rely on SHA-512 integrity verification from latest.yml
    if ('verifyUpdateCodeSignature' in instance) {
      instance.verifyUpdateCodeSignature = false;
    }

    instance.on('checking-for-update', () => {
      logger.log?.('[auto-updater] Checking for updates...');
      emitState({ status: 'checking', message: null });
    });

    instance.on('update-available', (info) => {
      const version = info?.version ?? null;
      logger.log?.(`[auto-updater] Update available: ${version ?? 'unknown'}`);
      emitState({ status: 'available', version, percent: 0, message: null });
    });

    instance.on('update-not-available', (info) => {
      logger.log?.('[auto-updater] App is up to date.');
      emitState({ status: 'not-available', version: info?.version ?? null, percent: 0, message: null });
    });

    instance.on('download-progress', (progress) => {
      const percent = Math.max(0, Math.min(100, Math.round(Number(progress?.percent ?? 0))));
      emitState({ status: 'downloading', percent, message: null });
    });

    instance.on('update-downloaded', (info) => {
      const version = info?.version ?? state.version ?? null;
      logger.log?.(`[auto-updater] Update downloaded: ${version ?? 'unknown'}`);
      emitState({ status: 'downloaded', version, percent: 100, message: null });
    });

    instance.on('error', (err) => {
      const message = formatUpdateError(err);
      logger.warn?.(`[auto-updater] ${message}`);
      emitState({ status: 'error', message });
    });

    updater = instance;
    return updater;
  };

  const checkForUpdates = async (manual = false) => {
    if (!isEnabled) return { ...state };
    const instance = getUpdater();
    if (!instance) return { ...state };
    emitState({ manual: Boolean(manual), message: null });
    try {
      await instance.checkForUpdates();
    } catch (err) {
      const message = formatUpdateError(err);
      logger.warn?.(`[auto-updater] Check failed: ${message}`);
      emitState({ status: 'error', message });
    }
    return { ...state };
  };

  const downloadUpdate = async () => {
    if (!isEnabled) return { ...state };
    const instance = getUpdater();
    if (!instance) return { ...state };
    try {
      emitState({ status: 'downloading', percent: 0, message: null });
      await instance.downloadUpdate();
    } catch (err) {
      const message = formatUpdateError(err);
      logger.warn?.(`[auto-updater] Download failed: ${message}`);
      emitState({ status: 'error', message });
    }
    return { ...state };
  };

  const installAndRestart = async () => {
    if (!isEnabled) return false;
    const instance = getUpdater();
    if (!instance) return false;
    try {
      await stopBackend();
    } catch (err) {
      logger.warn?.(`[auto-updater] stopBackend warning: ${err instanceof Error ? err.message : String(err)}`);
    }
    instance.quitAndInstall(false, true);
    return true;
  };

  const start = ({ delayMs = 5000 } = {}) => {
    if (!isEnabled || timer) return;
    timer = setTimeout(() => {
      timer = null;
      void checkForUpdates(false);
    }, Math.max(0, delayMs));
    timer.unref?.();
  };

  const registerIpc = () => {
    if (!ipcMain || ipcRegistered) return;
    ipcRegistered = true;
    ipcMain.handle('nexus:update-get-state', () => ({ ...state }));
    ipcMain.handle('nexus:update-check', () => checkForUpdates(true));
    ipcMain.handle('nexus:update-download', () => downloadUpdate());
    ipcMain.handle('nexus:update-install', () => installAndRestart());
  };

  const dispose = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    isEnabled,
    getState: () => ({ ...state }),
    start,
    checkForUpdates,
    downloadUpdate,
    installAndRestart,
    registerIpc,
    dispose,
  };
}

class MockAutoUpdater extends EventEmitter {
  async checkForUpdates() {}
  async downloadUpdate() {}
  quitAndInstall() {}
}

module.exports = {
  createAutoUpdaterController,
  formatUpdateError,
  MockAutoUpdater,
};
