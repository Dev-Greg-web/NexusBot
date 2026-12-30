import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLoopRepeatGuard, MAX_IDENTICAL_CALL_REPEATS } from '../../modules/computer-use/loopRepeatGuard.ts';
import { assessSearchRelevance, detectPageAccessBarrier } from '../../modules/browser/browserRelevance.ts';
import { executeBrowserTool } from '../../modules/browser/browserService.ts';
import { searchWeb } from '../../modules/tools/webSearch.ts';
import { isRetryableHttpStatus, classifyHttpError } from '../../shared/providers/sse.ts';
import { buildContinuationPrompt } from '../../modules/computer-use/workflowContinuation.ts';
import { screenshotFreshness } from '../../modules/computer-use/screenshotFreshness.ts';
import { classifyErrorCategory, evaluateSelfHealPolicy } from '../../modules/tasks/selfHealingGuard.ts';
import { executeLocalFsTool } from '../../modules/computer-use/localFileService.ts';
import { mapVerificationOutcome, verifyExpectedDirs } from '../../modules/tasks/taskVerifierExtras.ts';
import { initDatabase, getDatabase } from '../../shared/database/db/connection.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';

describe('NEXUS Autonomy & Reliability Regressions', () => {
  const tempDirs: string[] = [];
  const makeTemp = () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-auto-rel-'));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    screenshotFreshness.resetForTesting();
    for (const d of tempDirs.splice(0)) {
      try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    vi.restoreAllMocks();
  });

  it('loopRepeatGuard allows shell_exec re-run after intervening fs_write_file, blocks consecutive duplicates and caps repeats', () => {
    const guard = createLoopRepeatGuard();
    const shellKey = 'shell_exec:{"command":"npm test"}';
    const writeKey = 'fs_write_file:{"path":"a.ts","content":"fix"}';

    // Batch 1: shell_exec fails
    guard.beginBatch();
    expect(guard.canExecute('shell_exec', shellKey, false)).toBe(true);
    guard.recordAttempt('shell_exec', shellKey);
    guard.recordResult('shell_exec', shellKey, false, true);

    // Same batch duplicate blocked
    expect(guard.canExecute('shell_exec', shellKey, false)).toBe(false);

    // Next batch with no intervening change: still blocked
    guard.beginBatch();
    expect(guard.canExecute('shell_exec', shellKey, false)).toBe(false);

    // Intervening fs_write_file succeeds -> shell_exec becomes allowed again
    guard.recordAttempt('fs_write_file', writeKey);
    guard.recordResult('fs_write_file', writeKey, true, true);
    guard.beginBatch();
    expect(guard.canExecute('shell_exec', shellKey, false)).toBe(true);

    // Exhaust repeat cap
    for (let i = 1; i < MAX_IDENTICAL_CALL_REPEATS; i++) {
      guard.recordAttempt('shell_exec', shellKey);
      guard.recordResult('shell_exec', shellKey, false, true);
      guard.recordAttempt('fs_write_file', `${writeKey}:${i}`);
      guard.recordResult('fs_write_file', `${writeKey}:${i}`, true, true);
      guard.beginBatch();
    }
    expect(guard.getExecutionCount(shellKey)).toBe(MAX_IDENTICAL_CALL_REPEATS);
    expect(guard.canExecute('shell_exec', shellKey, false)).toBe(false);
  });

  it('loopRepeatGuard still blocks presentation_create when phase guard rejects', () => {
    const guard = createLoopRepeatGuard();
    guard.beginBatch();
    expect(guard.canExecute('presentation_create', 'presentation_create:{}', true)).toBe(false);
  });

  it('browserRelevance detects snippet-only, low-relevance results, and page barriers', () => {
    const relSnippet = assessSearchRelevance('TypeScript strict mode', [
      { title: 'TypeScript strict mode guide', url: 'https://example.com/ts', domain: 'example.com', snippet: 'How to enable strict mode in TypeScript' },
    ]);
    expect(relSnippet.snippetOnly).toBe(true);
    expect(relSnippet.warning).toMatch(/snippets only/i);

    const relLow = assessSearchRelevance('DaVinci Resolve render export', [
      { title: 'Cooking pasta', url: 'https://example.com/pasta', domain: 'example.com', snippet: 'Italian food recipe', content: 'Boil water and add pasta.' },
    ]);
    expect(relLow.lowRelevance).toBe(true);
    expect(relLow.relevantCount).toBe(0);

    const loginBarrier = detectPageAccessBarrier('https://accounts.google.com/signin', 'Sign in', 'Sign in to continue');
    expect(loginBarrier.blocked).toBe(true);
    expect(loginBarrier.kind).toBe('login_required');

    const jsBarrier = detectPageAccessBarrier('https://spa.example.com', 'App', 'You need to enable JavaScript to run this app.');
    expect(jsBarrier.blocked).toBe(true);
    expect(jsBarrier.kind).toBe('js_required');
  });

  it('browser_web_search returns verified=false for snippet-only results', async () => {
    const fakeBingHtml = `
      <ol><li class="b_algo">
        <h2><a href="https://example.org/docs">Example Docs</a></h2>
        <p>Example snippet about quantum widgets.</p>
      </li></ol>`;
    const mockFetch = vi.fn()
      .mockResolvedValueOnce(new Response(fakeBingHtml, { status: 200, headers: { 'content-type': 'text/html' } }))
      .mockResolvedValueOnce(new Response('Forbidden', { status: 403, headers: { 'content-type': 'text/plain' } })) as unknown as typeof fetch;

    const res = await executeBrowserTool('browser_web_search', { query: 'quantum widgets' }, { fetcher: mockFetch });
    expect(res.ok).toBe(true);
    expect(res.verified).toBe(false);
    expect(res.status).toBe('executed');
    expect(res.text).toContain('[SEARCH WARNING]');
  });

  it('webSearch blocks SSRF private IP result URLs during page fetch', async () => {
    const fakeBingHtml = `
      <ol><li class="b_algo">
        <h2><a href="http://127.0.0.1:8787/api/health">Local Health</a></h2>
        <p>Should not be fetched.</p>
      </li></ol>`;
    const mockFetch = vi.fn()
      .mockResolvedValueOnce(new Response(fakeBingHtml, { status: 200, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch;

    const results = await searchWeb('local health', mockFetch);
    expect(results).toHaveLength(1);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(results[0].content).toBeUndefined();
  });

  it('sse.ts classifies HTTP 500 as retryable so Smart Router can fall back', () => {
    expect(isRetryableHttpStatus(500)).toBe(true);
    const err = classifyHttpError('gemini', 500, 'Internal error');
    expect(err.retryable).toBe(true);
    expect(err.status).toBe(500);
  });

  it('workflowContinuation uses body JSON syntax matching COMPUTER_USE_TAG_SYNTAX', () => {
    const prompt = buildContinuationPrompt({ attempt: 1, maxAttempts: 2, requiredTools: ['presentation'] });
    expect(prompt).toContain('<computer_tool name="presentation_create">{');
    expect(prompt).toContain('</computer_tool>');
    expect(prompt).not.toContain('args=');
  });

  it('localFileService bounds fs_read_file and handles Windows case-only fs_move', () => {
    const dir = makeTemp();
    const bigFile = path.join(dir, 'big.txt');
    writeFileSync(bigFile, 'A'.repeat(2000), 'utf8');
    const readRes = executeLocalFsTool('fs_read_file', { path: bigFile, maxBytes: 100 }, [dir]);
    expect(readRes.ok).toBe(true);
    const readRaw = readRes.raw as Record<string, unknown>;
    expect(readRaw.truncated).toBe(true);
    expect(readRaw.bytes).toBe(2000);
    expect(readRaw.readBytes).toBe(100);

    const src = path.join(dir, 'report.txt');
    const dst = path.join(dir, 'Report.txt');
    writeFileSync(src, 'hello', 'utf8');
    const moveRes = executeLocalFsTool('fs_move', { source: src, destination: dst }, [dir]);
    expect(moveRes.ok).toBe(true);
    expect(moveRes.verified).toBe(true);
    expect(existsSync(dst)).toBe(true);
  });

  it('sqliteTaskRepo.leaseById leases only the requested task ID', () => {
    initDatabase(':memory:');
    const db = getDatabase();
    const repo = new SqliteTaskRepository(db);
    const { task: t1 } = repo.enqueue({ agentId: 'nexus-orchestrator', prompt: 'first', priority: 10 });
    const { task: t2 } = repo.enqueue({ agentId: 'nexus-orchestrator', prompt: 'second', priority: 1 });

    const leased = repo.leaseById(t2.id, 'wf-step-2', 30_000, Date.now());
    expect(leased?.task.id).toBe(t2.id);
    expect(repo.getById(t1.id)?.status).toBe('queued');
  });

  it('taskVerifierExtras maps unified outcomes and checks expectedDirs', () => {
    const dir = makeTemp();
    expect(mapVerificationOutcome('COMPLETED')).toBe('SUCCESS');
    expect(mapVerificationOutcome('PARTIALLY_COMPLETED')).toBe('PARTIAL_SUCCESS');
    expect(mapVerificationOutcome('FAILED', { blocked: true })).toBe('BLOCKED');
    expect(mapVerificationOutcome('FAILED', { cancelled: true })).toBe('CANCELLED');
    expect(mapVerificationOutcome('FAILED', { unknown: true })).toBe('UNKNOWN');

    const ev = verifyExpectedDirs([dir, path.join(dir, 'missing-dir')]);
    expect(ev).toHaveLength(2);
    expect(ev[0].passed).toBe(true);
    expect(ev[1].passed).toBe(false);
  });

  it('screenshotFreshness invalidates on age, window change, and mutation', () => {
    const t0 = 1_000_000;
    screenshotFreshness.recordCapture('t1', 'Notepad', t0);
    expect(screenshotFreshness.check('t1', 'Notepad', t0 + 1000).fresh).toBe(true);
    expect(screenshotFreshness.check('t1', 'Chrome', t0 + 1000).fresh).toBe(false);
    expect(screenshotFreshness.check('t1', 'Notepad', t0 + 20_000).fresh).toBe(false);
    screenshotFreshness.invalidate('t1', 'Mutating GUI action ran.');
    expect(screenshotFreshness.check('t1', 'Notepad', t0 + 500).fresh).toBe(false);
  });

  it('selfHealingGuard blocks auto-heal on quota/auth/provider/cancelled/restricted areas', () => {
    expect(classifyErrorCategory('HTTP 429 quota exceeded')).toBe('AUTH_QUOTA');
    expect(classifyErrorCategory('503 Service temporarily unavailable')).toBe('INFRA_PROVIDER');
    expect(classifyErrorCategory('Emergency Stop active')).toBe('CANCELLED');
    expect(classifyErrorCategory('Exit code 1: AssertionError')).toBe('CODE_OR_TOOL');

    expect(evaluateSelfHealPolicy({ category: 'AUTH_QUOTA', attemptCount: 0, maxAttempts: 2 }).allowed).toBe(false);
    expect(evaluateSelfHealPolicy({ category: 'INFRA_PROVIDER', attemptCount: 0, maxAttempts: 2 }).allowed).toBe(false);
    expect(evaluateSelfHealPolicy({ category: 'CANCELLED', attemptCount: 0, maxAttempts: 2 }).allowed).toBe(false);
    expect(evaluateSelfHealPolicy({ category: 'CODE_OR_TOOL', attemptCount: 0, maxAttempts: 2, touchesRestrictedArea: ['emergency_stop'] }).requiresApproval).toBe(true);
    expect(evaluateSelfHealPolicy({ category: 'CODE_OR_TOOL', attemptCount: 2, maxAttempts: 2 }).allowed).toBe(false);
    expect(evaluateSelfHealPolicy({ category: 'CODE_OR_TOOL', attemptCount: 0, maxAttempts: 2 }).allowed).toBe(true);
  });
});
