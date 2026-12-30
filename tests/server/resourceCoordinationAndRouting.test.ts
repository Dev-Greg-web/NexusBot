import { describe, expect, it } from 'vitest';
import { TaskResourceCoordinator } from '../../modules/tasks/taskResourceCoordinator.ts';
import { classifyErrorCategory } from '../../modules/tasks/selfHealingGuard.ts';
import { DesktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { detectComputeriusSpecializations } from '../../modules/tools/computeriusRoutingRules.ts';

describe('Stage 4: Resource Coordination, Arbiter Idle & Routing', () => {
  it('serializes exclusive desktop resource while allowing parallel distinct browser tabs', () => {
    const coord = new TaskResourceCoordinator();
    expect(coord.tryAcquire('task-gui-1', ['desktop'])).toBe(true);
    expect(coord.tryAcquire('task-gui-2', ['desktop'])).toBe(false);

    expect(coord.tryAcquire('task-web-1', ['browser_tab:t1'])).toBe(true);
    expect(coord.tryAcquire('task-web-2', ['browser_tab:t2'])).toBe(true);
    expect(coord.tryAcquire('task-web-3', ['browser_tab:t1'])).toBe(false);

    coord.release('task-gui-1');
    expect(coord.tryAcquire('task-gui-2', ['desktop'])).toBe(true);
  });

  it('classifies Chrome CDP disconnect and lock conflicts as INFRA_PROVIDER', () => {
    expect(classifyErrorCategory('CHROME_CDP_DISCONNECTED: socket closed')).toBe('INFRA_PROVIDER');
    expect(classifyErrorCategory('CHROME_PROFILE_LOCKED: profile in use')).toBe('INFRA_PROVIDER');
    expect(classifyErrorCategory('DESK_MCP_DISCONNECTED: pipe closed')).toBe('INFRA_PROVIDER');
  });

  it('respects desktopIdleThresholdMs in cooperative mode only', () => {
    let mode: 'cooperative' | 'ai_control' = 'cooperative';
    const arbiter = new DesktopControlArbiter(
      undefined,
      () => ({ desktopControlMode: mode, desktopIdleThresholdMs: 2500 }),
    );
    arbiter.recordHumanInput(1000);
    expect(arbiter.getCooperativeIdleWaitMs(2000)).toBe(1500);
    expect(arbiter.getCooperativeIdleWaitMs(4000)).toBe(0);

    mode = 'ai_control';
    expect(arbiter.getCooperativeIdleWaitMs(2000)).toBe(0);
  });

  it('detects NotebookLM specialization without falling back blindly to generic browser', () => {
    const matched = detectComputeriusSpecializations('Przeanalizuj materiały w NotebookLM i przygotuj prezentację');
    expect(matched.notebooklm).toBe(true);
  });
});
