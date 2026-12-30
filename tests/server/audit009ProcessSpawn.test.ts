import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { killProcessTreeSafe, openUrlSafely, spawnDetachedSafe } from '../../modules/computer-use/processSpawn.ts';

describe('AUDIT-009: safe spawn error handling & child process cleanup', () => {
  it('does not crash with uncaughtException when spawning a non-existent binary', async () => {
    const res = spawnDetachedSafe('__nexus_definitely_missing_binary_xyz__', ['--help']);
    expect(typeof res.ok).toBe('boolean');
    await new Promise((r) => setTimeout(r, 60));
  });

  it('rejects non-http(s) URLs in openUrlSafely', () => {
    expect(openUrlSafely('file:///etc/passwd').ok).toBe(false);
    expect(openUrlSafely('javascript:alert(1)').ok).toBe(false);
    expect(openUrlSafely('not-a-url').ok).toBe(false);
  });

  it('does not throw when killProcessTreeSafe receives an already-exited fake child', () => {
    const fake = Object.assign(new EventEmitter(), {
      pid: 999999,
      kill: () => { throw new Error('ESRCH'); },
    }) as unknown as ChildProcess;
    expect(() => killProcessTreeSafe(fake)).not.toThrow();
  });
});
