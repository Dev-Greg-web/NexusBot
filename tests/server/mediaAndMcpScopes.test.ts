import { describe, expect, it, vi } from 'vitest';
import { filterToolsByScope, assertToolAllowedInScope } from '../../modules/integrations/mcp/mcpToolScope.ts';
import { getNotebookLmAllowlist } from '../../modules/integrations/notebooklm/notebooklmMcpScopes.ts';
import { routeMediaGeneration } from '../../modules/media/generation/mediaGenerationRouter.ts';

describe('NotebookLM MCP scopes', () => {
  const allTools = [
    { name: 'notebook_query' },
    { name: 'notebook_list' },
    { name: 'audio_overview_create' },
    { name: 'quiz_create' },
  ];

  it('filters researcher scope to exclude studio tools', () => {
    const allowed = filterToolsByScope(allTools, getNotebookLmAllowlist('mcp:notebooklm:researcher'));
    const names = allowed.map((t) => t.name);
    expect(names).toContain('notebook_query');
    expect(names).toContain('notebook_list');
    expect(names).not.toContain('audio_overview_create');
    expect(names).not.toContain('quiz_create');
  });

  it('blocks researcher from calling studio tools', () => {
    expect(() =>
      assertToolAllowedInScope('audio_overview_create', getNotebookLmAllowlist('mcp:notebooklm:researcher'), 'mcp:notebooklm:researcher'),
    ).toThrow(/not permitted/);
  });
});

describe('mediaGenerationRouter', () => {
  it('succeeds via Google Flow without touching ComfyUI', async () => {
    const comfyStats = vi.fn();
    const res = await routeMediaGeneration(
      { prompt: 'sunset', outPath: 'out.png', kind: 'image' },
      {
        flowImage: async () => ({ ok: true, outputPath: 'out.png', raw: null }),
        verify: () => ({ verified: true, sizeBytes: 1234, format: 'png' }),
        comfyClient: {
          getSystemStats: comfyStats,
          queuePrompt: vi.fn(),
          waitForOutput: vi.fn(),
          downloadView: vi.fn(),
        },
      },
    );
    expect(res.ok).toBe(true);
    expect(res.providerUsed).toBe('google_flow');
    expect(res.fallbackTriggered).toBe(false);
    expect(comfyStats).not.toHaveBeenCalled();
  });

  it('falls back to ComfyUI when Google Flow fails with quota', async () => {
    const res = await routeMediaGeneration(
      { prompt: 'cat', outPath: 'data/test_fallback_img.png', kind: 'image' },
      {
        flowImage: async () => ({ ok: false, errorKind: 'quota', error: 'Daily limit reached' }),
        verify: () => ({ verified: true, sizeBytes: 2048, format: 'png' }),
        comfyClient: {
          getSystemStats: async () => ({ reachable: true, url: 'http://127.0.0.1:8188' }),
          queuePrompt: async () => ({ promptId: 'p-1' }),
          waitForOutput: async () => [{ filename: 'a.png', subfolder: '', type: 'output' }],
          downloadView: async () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        },
      },
    );
    expect(res.ok).toBe(true);
    expect(res.providerUsed).toBe('comfyui');
    expect(res.fallbackTriggered).toBe(true);
    expect(res.fallbackReason).toContain('quota');
  });

  it('respects forceProvider comfyui and skips Google Flow', async () => {
    const flowImage = vi.fn();
    const res = await routeMediaGeneration(
      { prompt: 'robot', outPath: 'data/test_force_img.png', kind: 'image', forceProvider: 'comfyui' },
      {
        flowImage,
        verify: () => ({ verified: true, sizeBytes: 512, format: 'png' }),
        comfyClient: {
          getSystemStats: async () => ({ reachable: true, url: 'http://127.0.0.1:8188' }),
          queuePrompt: async () => ({ promptId: 'p-2' }),
          waitForOutput: async () => [{ filename: 'b.png', subfolder: '', type: 'output' }],
          downloadView: async () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        },
      },
    );
    expect(res.ok).toBe(true);
    expect(res.providerUsed).toBe('comfyui');
    expect(flowImage).not.toHaveBeenCalled();
  });

  it('aborts when AbortSignal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const res = await routeMediaGeneration({
      prompt: 'test',
      outPath: 'out.png',
      kind: 'image',
      signal: controller.signal,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toBe('Aborted');
  });
});
