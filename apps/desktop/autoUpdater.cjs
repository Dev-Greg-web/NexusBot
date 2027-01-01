'use strict';

const { EventEmitter } = require('node:events');
const { formatUpdateError, normalizeReleaseNotes, readPackageVersionFallback } = require('./autoUpdaterHelpers.cjs');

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
  const currentVersion =
    (typeof app?.getVersion === 'function' ? String(app.getVersion()).trim() : '') ||
    readPackageVersionFallback();

  let state = {
    supported: isEnabled,
    enabled: isEnabled,
    currentVersion,
    status: 'idle',
    availableVersion: null,
    version: null,
    releaseName: null,
    releaseNotes: null,
    downloadPercent: 0,
    percent: 0,
    bytesPerSecond: 0,
    transferred: 0,
    total: 0,
    manual: false,
    message: null,
    error: null,
  };
  let timer = null;
  let ipcRegistered = false;
  let updater = null;

  const snapshot = () => ({ ...state });

  const emitState = (patch) => {
    state = { ...state, ...patch };
    const win = getMainWindow();
    if (win && !win.isDestroyed?.() && win.webContents && !win.webContents.isDestroyed?.()) {
      try {
        win.webContents.send('nexus:update-status', snapshot());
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
      emitState({ status: 'checking', message: null, error: null });
    });

    instance.on('update-available', (info) => {
      const version = info?.version ? String(info.version).replace(/^v/i, '') : null;
      const releaseName = typeof info?.releaseName === 'string' ? info.releaseName.trim() || null : null;
      const releaseNotes = normalizeReleaseNotes(info?.releaseNotes);
      logger.log?.(`[auto-updater] Update available: ${version ?? 'unknown'}`);
      emitState({
        status: 'available',
        version,
        availableVersion: version,
        releaseName,
        releaseNotes,
        percent: 0,
        downloadPercent: 0,
        bytesPerSecond: 0,
        transferred: 0,
        total: 0,
        message: null,
        error: null,
      });
    });

    instance.on('update-not-available', (info) => {
      logger.log?.('[auto-updater] App is up to date.');
      const version = info?.version ? String(info.version).replace(/^v/i, '') : null;
      emitState({
        status: 'not-available',
        version,
        availableVersion: null,
        percent: 0,
        downloadPercent: 0,
        bytesPerSecond: 0,
        message: null,
        error: null,
      });
    });

    instance.on('download-progress', (progress) => {
      const percent = Math.max(0, Math.min(100, Math.round(Number(progress?.percent ?? 0))));
      const bytesPerSecond = Math.max(0, Number(progress?.bytesPerSecond ?? 0));
      const transferred = Math.max(0, Number(progress?.transferred ?? 0));
      const total = Math.max(0, Number(progress?.total ?? 0));
      emitState({
        status: 'downloading',
        percent,
        downloadPercent: percent,
        bytesPerSecond,
        transferred,
        total,
        message: null,
        error: null,
      });
    });

    instance.on('update-downloaded', (info) => {
      const version = info?.version ? String(info.version).replace(/^v/i, '') : state.version ?? null;
      const releaseName = typeof info?.releaseName === 'string' ? info.releaseName.trim() || state.releaseName : state.releaseName;
      const releaseNotes = normalizeReleaseNotes(info?.releaseNotes) ?? state.releaseNotes;
      logger.log?.(`[auto-updater] Update downloaded: ${version ?? 'unknown'}`);
      emitState({
        status: 'downloaded',
        version,
        availableVersion: version,
        releaseName,
        releaseNotes,
        percent: 100,
        downloadPercent: 100,
        bytesPerSecond: 0,
        message: null,
        error: null,
      });
    });

    instance.on('error', (err) => {
      const message = formatUpdateError(err);
      logger.warn?.(`[auto-updater] ${message}`);
      emitState({ status: 'error', message, error: message, bytesPerSecond: 0 });
    });

    updater = instance;
    return updater;
  };

  const checkForUpdates = async (manual = false) => {
    if (!isEnabled) return snapshot();
    const instance = getUpdater();
    if (!instance) return snapshot();
    emitState({ manual: Boolean(manual), message: null, error: null });
    try {
      await instance.checkForUpdates();
    } catch (err) {
      const message = formatUpdateError(err);
      logger.warn?.(`[auto-updater] Check failed: ${message}`);
      emitState({ status: 'error', message, error: message });
    }
    return snapshot();
  };

  const downloadUpdate = async () => {
    if (!isEnabled) return snapshot();
    const instance = getUpdater();
    if (!instance) return snapshot();
    try {
      emitState({ status: 'downloading', percent: 0, downloadPercent: 0, bytesPerSecond: 0, message: null, error: null });
      await instance.downloadUpdate();
    } catch (err) {
      const message = formatUpdateError(err);
      logger.warn?.(`[auto-updater] Download failed: ${message}`);
      emitState({ status: 'error', message, error: message, bytesPerSecond: 0 });
    }
    return snapshot();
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
    ipcMain.handle('nexus:update-get-state', () => snapshot());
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
    getState: snapshot,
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
  normalizeReleaseNotes,
  MockAutoUpdater,
};
