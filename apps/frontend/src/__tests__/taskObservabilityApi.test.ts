import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchTaskObservability } from '../utils/taskObservabilityApi';

const event = (seq: number) => ({ seq, id: `evt-${seq}`, type: 'task.phase', payload: { phase: 'RUNNING' }, createdAt: `2026-01-01T00:00:0${seq}Z` });
const task = { id: 'task-api', agentId: 'agent', prompt: 'observe', status: 'running', attempt: 1, maxAttempts: 3, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:01Z' };

afterEach(() => vi.unstubAllGlobals());

describe('Task Observability API history recovery', () => {
  it('loads all event pages and removes duplicate records after reconnect overlap', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const page = url.includes('afterSeq=0') ? { events: [event(1), event(2)], lastSeq: 2, hasMore: true } : { events: [event(2), event(3)], lastSeq: 3, hasMore: false };
      return new Response(JSON.stringify({ task, runs: [], participants: [], tools: [], artifacts: [], ...page }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const detail = await fetchTaskObservability('task-api');
    expect(detail.events.map((item) => item.seq)).toEqual([1, 2, 3]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain('afterSeq=2');
  });
});
