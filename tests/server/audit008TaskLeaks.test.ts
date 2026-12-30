import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appLifecycleManager, type ProcessController } from '../../modules/computer-use/appLifecycleManager.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { screenshotFreshness } from '../../modules/computer-use/screenshotFreshness.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

const fakeController: ProcessController = {
  listProcesses: () => [],
  listWindows: () => [],
  isProcessAlive: () => false,
  sendCloseWindow: () => true,
  closeMainWindow: () => true,
  terminateProcessById: () => true,
  checkAndSaveOffice: () => ({ hasUnsaved: false, savedCount: 0, unsavedDetails: [] }),
  sleep: async () => {},
};

describe('AUDIT-008: task entry leaks & bounded retention', () => {
  beforeEach(() => {
    appLifecycleManager.setControllerForTesting(fakeController);
    appLifecycleManager.resetForTesting();
    screenshotFreshness.resetForTesting();
    killSwitch.release();
  });

  afterEach(() => {
    appLifecycleManager.resetForTesting();
    screenshotFreshness.resetForTesting();
    killSwitch.release();
  });

  it('releases appLifecycleManager and screenshotFreshness entries on clearActiveTask', () => {
    const taskId = 'audit008-task-1';
    computerUseService.setActiveTask(taskId, 'leak test');
    screenshotFreshness.recordCapture(taskId, 'Notepad');
    expect(appLifecycleManager.getTrackedTaskCount()).toBe(1);
    expect(screenshotFreshness.size()).toBe(1);

    computerUseService.clearActiveTask(taskId, 'COMPLETED');
    expect(appLifecycleManager.getTrackedTaskCount()).toBe(0);
    expect(screenshotFreshness.size()).toBe(0);
  });

  it('does not create phantom screenshotFreshness entries on invalidate for unknown tasks', () => {
    screenshotFreshness.invalidate('never-captured', 'mutating action');
    expect(screenshotFreshness.size()).toBe(0);
    expect(screenshotFreshness.check('never-captured', null).fresh).toBe(false);
  });

  it('enforces bounded retention caps for abandoned tasks', () => {
    for (let i = 0; i < 250; i++) {
      screenshotFreshness.recordCapture(`sf-${i}`, 'Win');
    }
    expect(screenshotFreshness.size()).toBeLessThanOrEqual(200);

    for (let i = 0; i < 230; i++) {
      appLifecycleManager.beginTask(`lm-${i}`);
    }
    expect(appLifecycleManager.getTrackedTaskCount()).toBeLessThanOrEqual(200);
  });
});
