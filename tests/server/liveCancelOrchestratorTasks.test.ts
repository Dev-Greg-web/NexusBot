import { describe, expect, it, vi } from 'vitest';
import { cancelOrchestratorTasks } from '../../modules/nexus-live/liveCancelTasks.ts';
import { VOICE_SYSTEM_PROMPT } from '../../modules/nexus-live/livePromptAndHelpers.ts';
import { LIVE_GROQ_TOOLS } from '../../modules/nexus-live/groqLiveTools.ts';
import type { TaskRecord } from '../../modules/tasks/taskInterfaces.ts';

function makeTask(id: string, status: TaskRecord['status'], liveSessionId?: string): TaskRecord {
  const now = new Date().toISOString();
  return {
    id,
    agentId: 'orchestrator',
    prompt: 'Test task',
    status,
    payload: liveSessionId ? { source: 'live_mode', liveSessionId } : {},
    attempt: 0,
    maxAttempts: 1,
    nextRunAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

describe('NEXUS LIVE cancel_orchestrator_tasks', () => {
  it('registers cancel_orchestrator_tasks in tools and VOICE_SYSTEM_PROMPT', () => {
    expect(LIVE_GROQ_TOOLS.some((t) => t.function.name === 'cancel_orchestrator_tasks')).toBe(true);
    expect(VOICE_SYSTEM_PROMPT).toContain('cancel_orchestrator_tasks');
  });

  it('aborts active task in taskWorker, cancels queued/running repo tasks, and interrupts TTS', () => {
    const runningTask = makeTask('task-run-1', 'running', 'sess-1');
    const queuedTask = makeTask('task-q-2', 'queued', 'sess-1');
    const onAbortTts = vi.fn();
    const cancelRunning = vi.fn((id: string) => id === 'task-run-1');
    const cancelInRepo = vi.fn((id: string) => ({ ...makeTask(id, 'cancelled', 'sess-1'), status: 'cancelled' as const }));

    const res = cancelOrchestratorTasks({
      sessionId: 'sess-1',
      taskRepo: {
        list: (filter) => (filter?.status === 'running' ? [runningTask] : [queuedTask]),
        cancel: cancelInRepo,
      },
      cancelRunning,
      getActiveIds: () => ['task-run-1'],
      onAbortTts,
    });

    expect(res.ok).toBe(true);
    expect(onAbortTts).toHaveBeenCalledTimes(1);
    expect(cancelRunning).toHaveBeenCalledWith('task-run-1');
    expect(cancelInRepo).toHaveBeenCalledWith('task-run-1');
    expect(cancelInRepo).toHaveBeenCalledWith('task-q-2');
    expect(res.abortedActiveIds).toContain('task-run-1');
    expect(res.cancelledIds).toEqual(['task-run-1', 'task-q-2']);
  });
});
