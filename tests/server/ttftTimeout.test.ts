import { describe, expect, it, vi } from 'vitest';
import { createStreamTimeoutController } from '../../shared/providers/timeout.ts';

describe('createStreamTimeoutController (TTFT)', () => {
  it('aborts and flags didTtftTimeout when provider sends no first token', () => {
    vi.useFakeTimers();
    const ctrl = createStreamTimeoutController(10_000, 1_000);
    expect(ctrl.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1_000);
    expect(ctrl.signal.aborted).toBe(true);
    expect(ctrl.didTtftTimeout()).toBe(true);
    ctrl.cleanup();
    vi.useRealTimers();
  });

  it('clears TTFT timer after first token arrives within window', () => {
    vi.useFakeTimers();
    const ctrl = createStreamTimeoutController(10_000, 1_000);
    vi.advanceTimersByTime(400);
    ctrl.markFirstToken();
    vi.advanceTimersByTime(5_000);
    expect(ctrl.signal.aborted).toBe(false);
    expect(ctrl.didTtftTimeout()).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(ctrl.signal.aborted).toBe(true);
    expect(ctrl.didTtftTimeout()).toBe(false);
    ctrl.cleanup();
    vi.useRealTimers();
  });

  it('does not flag TTFT timeout when provider closes/errors before first token', () => {
    vi.useFakeTimers();
    const ctrl = createStreamTimeoutController(10_000, 1_000);
    vi.advanceTimersByTime(200);
    ctrl.cleanup();
    vi.advanceTimersByTime(5_000);
    expect(ctrl.signal.aborted).toBe(false);
    expect(ctrl.didTtftTimeout()).toBe(false);
    vi.useRealTimers();
  });

  it('aborts immediately on external user cancellation without TTFT flag', () => {
    vi.useFakeTimers();
    const external = new AbortController();
    const ctrl = createStreamTimeoutController(10_000, 1_000, external.signal);
    external.abort();
    expect(ctrl.signal.aborted).toBe(true);
    expect(ctrl.didTtftTimeout()).toBe(false);
    ctrl.cleanup();
    vi.useRealTimers();
  });
});
