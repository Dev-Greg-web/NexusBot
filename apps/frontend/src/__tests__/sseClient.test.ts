import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _resetSseClientForTest,
  getSseConnectionState,
  subscribeSse,
} from '../utils/sseClient';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
  emit(payload: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

describe('Shared SSE Client (src/utils/sseClient.ts)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    _resetSseClientForTest();
  });

  afterEach(() => {
    _resetSseClientForTest();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('shares a single EventSource across multiple subscribers, deduplicates events, and closes after last unsubscribe', () => {
    const receivedA: unknown[] = [];
    const receivedB: unknown[] = [];
    const unsubA = subscribeSse((ev) => receivedA.push(ev));
    const unsubB = subscribeSse((ev) => receivedB.push(ev));

    expect(FakeEventSource.instances).toHaveLength(1);
    const es = FakeEventSource.instances[0];
    es.onopen?.();
    expect(getSseConnectionState().subscriberCount).toBe(2);

    // Duplicate event id delivered only once
    es.emit({ id: 'e1', seq: 10, type: 'task.completed' });
    es.emit({ id: 'e1', seq: 10, type: 'task.completed' });
    expect(receivedA).toHaveLength(1);
    expect(receivedB).toHaveLength(1);
    expect(getSseConnectionState().lastSeq).toBe(10);

    // Unsubscribing one keeps connection alive
    unsubA();
    vi.advanceTimersByTime(500);
    expect(es.closed).toBe(false);

    // Unsubscribing last closes after grace window
    unsubB();
    vi.advanceTimersByTime(300);
    expect(es.closed).toBe(true);
    expect(getSseConnectionState().active).toBe(false);
  });
});
