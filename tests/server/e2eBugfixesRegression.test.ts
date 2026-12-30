import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classifyHttpError, ProviderCallError } from '../../shared/providers/sse.ts';
import { classifyProviderError } from '../../shared/providers/providerRecovery.ts';
import { estimateGroqPromptTokens, GROQ_SAFE_PROMPT_TOKEN_LIMIT, streamGroq } from '../../shared/providers/groq.ts';
import { resolveCandidates } from '../../modules/router/routerCandidates.ts';
import { ComputerToolTagStreamFilter, stripComputerToolTags } from '../../modules/computer-use/computerUseToolCalls.ts';
import { resolveDocumentTitle, validateDocumentContent } from '../../modules/documents/documentTools.ts';
import { deleteSelectedNodes } from '../../apps/frontend/src/components/workflows/workflowBulkOps.ts';
import type { CanvasNode } from '../../apps/frontend/src/components/workflows/workflowTypes.ts';
import type { WorkflowGraphEdge } from '../../apps/frontend/src/components/workflows/workflowGraphCompiler.ts';
import { runWorkflowDagWaves } from '../../modules/workflows/workflowDagRunner.ts';
import { registerHtmlFileInVault } from '../../modules/media/vault/htmlVaultRegister.ts';
import { initDatabase } from '../../shared/database/db/connection.ts';
import { runDualBotWithSynthesis } from '../../apps/frontend/src/utils/dualBotChat.ts';
import type { Bot } from '../../apps/frontend/src/types/bot.ts';

describe('E2E bugfix regressions', () => {
  it('classifies Groq 413 TPM limit as retryable fallback trigger', () => {
    const httpErr = classifyHttpError('Groq', 413, 'Request too large for model openai/gpt-oss-120b. Limit 8000, Requested 11334.');
    expect(httpErr.retryable).toBe(true);
    expect(httpErr.status).toBe(413);
    expect(httpErr.failureKind).toBe('http_429');

    const classified = classifyProviderError(new Error('413 Request too large tokens per minute limit 8000'), false, false);
    expect(classified.retryable).toBe(true);
    expect(classified.kind).toBe('http_429');
    expect(classified.isFastTransient).toBe(true);
  });

  it('skips Groq candidates and rejects streamGroq when prompt exceeds 6500 estimated tokens', async () => {
    const bigText = 'a'.repeat((GROQ_SAFE_PROMPT_TOKEN_LIMIT + 500) * 4);
    expect(estimateGroqPromptTokens([{ role: 'user', content: bigText }])).toBeGreaterThan(GROQ_SAFE_PROMPT_TOKEN_LIMIT);

    const candidates = await resolveCandidates(
      {
        mode: 'manual',
        primary: { provider: 'groq', modelId: 'openai/gpt-oss-120b' },
        fallbacks: [{ provider: 'gemini', modelId: 'gemini-4-hydrogen' }],
        freePoolIds: [],
        useOpenRouterFreeAuto: false,
        messages: [{ role: 'user', content: bigText }],
      },
      4,
    );
    expect(candidates.some((c) => c.provider === 'groq')).toBe(false);
    expect(candidates[0].provider).toBe('gemini');

    await expect(
      streamGroq(
        'gsk-test-key',
        'openai/gpt-oss-120b',
        [{ role: 'user', content: bigText }],
        { temperature: 0.4, maxTokens: 1024 },
        () => {},
        new AbortController().signal,
      ),
    ).rejects.toMatchObject<Partial<ProviderCallError>>({ status: 413, retryable: true });
  });

  it('strips malformed \\</doc_create> tags and leaked English agent thoughts', () => {
    const raw = 'Now call doc_create.We need to output tool call.<doc_create>{"path":"C:/x.pdf","title":"Raport"}\\</doc_create> We will call doc_read next.\nGotowy wynik dla użytkownika.';
    const stripped = stripComputerToolTags(raw);
    expect(stripped).not.toContain('doc_create');
    expect(stripped).not.toContain('doc_read');
    expect(stripped).not.toContain('We need to output tool call');
    expect(stripped).toContain('Gotowy wynik dla użytkownika.');

    const filter = new ComputerToolTagStreamFilter();
    const out = filter.push('Start <doc_create>{"a":1}\\</doc_create> Koniec') + filter.finish().text;
    expect(out).not.toContain('doc_create');
    expect(out).toContain('Start');
    expect(out).toContain('Koniec');
  });

  it('rejects shallow 1-page doc_create reports and placeholder URLs, and resolves meaningful titles', () => {
    expect(resolveDocumentTitle({ title: 'Raport', subtitle: '5 najczęstszych błędów w JS' })).toBe('5 najczęstszych błędów w JS');
    expect(resolveDocumentTitle({ title: 'Report', topic: 'Analiza rynku EV' })).toBe('Analiza rynku EV');
    expect(resolveDocumentTitle({ title: 'Raport' }, 'C:/Users/Test/Desktop/bledy_react_2026.pdf')).toBe('bledy react 2026');

    const shallow = validateDocumentContent({ title: 'Raport', paragraphs: ['Krótki opis.'] }, { ext: '.pdf', toolName: 'doc_create' });
    expect(shallow.valid).toBe(false);
    expect(shallow.errors.some((e) => /too short/i.test(e))).toBe(true);

    const fakeLink = validateDocumentContent(
      {
        title: 'Test',
        paragraphs: ['A'.repeat(200) + ' https://stackoverflow.com/questions/1234567/fake-question'],
      },
      { ext: '.pdf', toolName: 'doc_create' },
    );
    expect(fakeLink.valid).toBe(false);
    expect(fakeLink.errors.some((e) => /stackoverflow/i.test(e))).toBe(true);
  });

  it('bulk-deletes multiple unlocked workflow nodes and connected edges in one step', () => {
    const nodes: CanvasNode[] = [
      { id: 'n1', kind: 'trigger', label: 'Start', x: 0, y: 0 },
      { id: 'n2', kind: 'llm', label: 'LLM', x: 100, y: 0 },
      { id: 'n3', kind: 'output', label: 'Out', x: 200, y: 0, locked: true },
      { id: 'n4', kind: 'prompt', label: 'Prompt', x: 300, y: 0 },
    ];
    const edges: WorkflowGraphEdge[] = [
      { id: 'e1', from: 'n1', to: 'n2' },
      { id: 'e2', from: 'n2', to: 'n3' },
      { id: 'e3', from: 'n3', to: 'n4' },
    ];
    const res = deleteSelectedNodes(nodes, edges, ['n1', 'n2', 'n3']);
    expect(res.deletedCount).toBe(2);
    expect(res.nodes.map((n) => n.id)).toEqual(['n3', 'n4']);
    expect(res.edges.map((e) => e.id)).toEqual(['e3']);
    expect(res.remainingSelectedIds).toEqual(['n3']);
  });

  it('returns failed nodeStates cleanly when a DAG workflow step fails', async () => {
    const db = initDatabase(':memory:');
    const res = await runWorkflowDagWaves({
      db,
      workflowId: 'wf-reg-fail',
      nodes: [
        { id: 's1', type: 'unknown_bad_kind' as never, title: 'Bad Node', x: 0, y: 0, data: { type: 'unknown_bad_kind' as never, config: {} } },
      ],
      connections: [],
    });
    expect(res.status).toBe('failed');
    expect(res.nodeStates.s1?.status).toBe('error');
    expect(res.nodeStates.s1?.error).toBeTruthy();
    db.close();
  });

  it('forces temporary: true for the second bot in Dual-Bot chat and shows Pracuje... status', async () => {
    const apiMod = await import('../../apps/frontend/src/utils/api.ts');
    const calls: Array<{ botId: string; temporary?: boolean }> = [];
    const updates: string[] = [];
    const spy = vi.spyOn(apiMod, 'streamBotChat').mockImplementation(async (payload, onEvent) => {
      calls.push({ botId: payload.botId, temporary: payload.temporary });
      onEvent({ type: 'delta', text: `OK from ${payload.botName}` });
      onEvent({ type: 'done', provider: 'gemini', modelId: 'gemini-4-hydrogen' });
    });

    const mkBot = (id: string, name: string): Bot => ({
      id, name, icon: 'bot', color: 'blue', description: '', instructions: '',
      aiConfig: { mode: 'manual', primary: { provider: 'gemini', modelId: 'gemini-4-hydrogen' }, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.5, maxTokens: 1024 } },
    });

    try {
      await runDualBotWithSynthesis({
        bot1: mkBot('bot-1', 'Atlas'),
        bot2: mkBot('bot-2', 'Forge Coder'),
        userText: 'Test',
        history: [],
        temporary: false,
        onUpdate: (md) => updates.push(md),
      });
    } finally {
      spy.mockRestore();
    }

    expect(calls.find((c) => c.botId === 'bot-1')?.temporary).toBe(false);
    expect(calls.find((c) => c.botId === 'bot-2')?.temporary).toBe(true);
    expect(updates[0]).toContain('Pracuje...');
  });

  describe('HTML Media Vault auto-registration', () => {
    let tmpDir = '';
    beforeEach(() => { tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-html-vault-')); });
    afterEach(() => { if (tmpDir) rmSync(tmpDir, { recursive: true, force: true }); });

    it('ignores non-HTML files and handles missing DB gracefully', async () => {
      const txtPath = path.join(tmpDir, 'note.txt');
      writeFileSync(txtPath, 'hello', 'utf8');
      expect(await registerHtmlFileInVault(txtPath)).toBeUndefined();
    });
  });
});
