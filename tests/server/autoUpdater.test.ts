import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { createAutoUpdaterController, MockAutoUpdater } = require('../../apps/desktop/autoUpdater.cjs') as {
  createAutoUpdaterController: (opts: Record<string, unknown>) => {
    isEnabled: boolean;
    getState: () => Record<string, unknown>;
    checkForUpdates: (manual?: boolean) => Promise<Record<string, unknown>>;
    downloadUpdate: () => Promise<Record<string, unknown>>;
    installAndRestart: () => Promise<boolean>;
    registerIpc: () => void;
    dispose: () => void;
  };
  MockAutoUpdater: new () => {
    emit: (event: string, payload?: unknown) => boolean;
    autoDownload: boolean;
    autoInstallOnAppQuit: boolean;
    verifyUpdateCodeSignature?: boolean;
    checkForUpdates: () => Promise<void>;
    downloadUpdate: () => Promise<void>;
    quitAndInstall: (isSilent?: boolean, isForceRunAfter?: boolean) => void;
  };
};

describe('autoUpdater controller', () => {
  it('stays disabled in non-packaged dev mode and cloud mode', async () => {
    const devCtrl = createAutoUpdaterController({
      app: { isPackaged: false },
      env: { NEXUS_RUNTIME_MODE: 'local' },
    });
    expect(devCtrl.isEnabled).toBe(false);
    expect((await devCtrl.checkForUpdates(true)).status).toBe('idle');
    expect(await devCtrl.installAndRestart()).toBe(false);

    const cloudCtrl = createAutoUpdaterController({
      app: { isPackaged: true },
      env: { NEXUS_RUNTIME_MODE: 'cloud' },
    });
    expect(cloudCtrl.isEnabled).toBe(false);
  });

  it('tracks checking -> available -> downloading -> downloaded -> installAndRestart and stops backend first', async () => {
    const mock = new MockAutoUpdater();
    mock.verifyUpdateCodeSignature = true;
    const callOrder: string[] = [];
    const sent: Array<Record<string, unknown>> = [];
    const handlers = new Map<string, () => unknown>();

    mock.checkForUpdates = async () => {
      mock.emit('checking-for-update');
      mock.emit('update-available', { version: '1.2.3' });
    };
    mock.downloadUpdate = async () => {
      mock.emit('download-progress', { percent: 54.6 });
      mock.emit('update-downloaded', { version: '1.2.3' });
    };
    mock.quitAndInstall = () => {
      callOrder.push('quitAndInstall');
    };

    const ctrl = createAutoUpdaterController({
      app: { isPackaged: true },
      env: { NEXUS_RUNTIME_MODE: 'local' },
      updater: mock,
      getMainWindow: () => ({
        isDestroyed: () => false,
        webContents: {
          isDestroyed: () => false,
          send: (_ch: string, payload: Record<string, unknown>) => sent.push(payload),
        },
      }),
      stopBackend: async () => { callOrder.push('stopBackend'); },
      ipcMain: { handle: (ch: string, fn: () => unknown) => handlers.set(ch, fn) },
      logger: { log: () => {}, warn: () => {} },
    });

    ctrl.registerIpc();
    expect(handlers.has('nexus:update-get-state')).toBe(true);
    expect(handlers.has('nexus:update-check')).toBe(true);
    expect(handlers.has('nexus:update-download')).toBe(true);
    expect(handlers.has('nexus:update-install')).toBe(true);

    await ctrl.checkForUpdates(true);
    expect(mock.autoDownload).toBe(false);
    expect(mock.autoInstallOnAppQuit).toBe(false);
    expect(mock.verifyUpdateCodeSignature).toBe(false);
    expect(ctrl.getState()).toMatchObject({ status: 'available', version: '1.2.3', manual: true });

    await ctrl.downloadUpdate();
    expect(ctrl.getState()).toMatchObject({ status: 'downloaded', version: '1.2.3', percent: 100 });
    expect(sent.some((s) => s.status === 'downloading' && s.percent === 55)).toBe(true);

    expect(await ctrl.installAndRestart()).toBe(true);
    expect(callOrder).toEqual(['stopBackend', 'quitAndInstall']);
  });

  it('handles offline and 404 latest.yml errors gracefully without throwing', async () => {
    const mock = new MockAutoUpdater();
    mock.checkForUpdates = vi.fn().mockRejectedValue(new Error('HttpError: 404 Cannot find latest.yml'));
    const ctrl = createAutoUpdaterController({
      app: { isPackaged: true },
      env: { NEXUS_RUNTIME_MODE: 'local' },
      updater: mock,
      logger: { log: () => {}, warn: () => {} },
    });

    const state = await ctrl.checkForUpdates(false);
    expect(state.status).toBe('error');
    expect(String(state.message)).toMatch(/latest\.yml/i);
  });
});
