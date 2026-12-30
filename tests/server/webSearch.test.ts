import { describe, expect, it, vi } from 'vitest';
import { searchWeb } from '../../modules/tools/webSearch.ts';
import { runMentionedTools } from '../../modules/tools/toolRunner.ts';
import { prepareChatMessages } from '../../apps/backend/routes/chatRoutePrompt.ts';

const response = (body: string, url = '') => ({ ok: true, status: 200, url, headers: new Headers({ 'content-type': 'text/html' }), text: async () => body }) as Response;

describe('real web search integration', () => {
  it('parses actual-shaped search result URLs and retrieves source page text', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response('<li class="b_algo"><h2><a href="https://openai.com/blog/chatgpt">OpenAI ChatGPT</a></h2><p>Official announcement</p></li>'))
      .mockResolvedValueOnce(response('<html><title>ChatGPT</title><body>OpenAI introduced ChatGPT as a conversational model.</body></html>', 'https://openai.com/blog/chatgpt'));
    const results = await searchWeb('ChatGPT', fetcher as typeof fetch);
    expect(results[0]).toMatchObject({ title: 'OpenAI ChatGPT', url: 'https://openai.com/blog/chatgpt', domain: 'openai.com' });
    expect(results[0].content).toContain('OpenAI introduced ChatGPT');
    expect(results[0].url).toBe('https://openai.com/blog/chatgpt');
    expect(results[0].domain).toBe('openai.com');
  });

  it('rejects empty/unparseable results instead of manufacturing data', async () => {
    const emptyFetch = vi.fn().mockResolvedValue(response('<html><body>No result elements</body></html>'));
    await expect(searchWeb('nothing', emptyFetch as typeof fetch)).rejects.toThrow(/no parseable results/i);
  });

  it('classifies a page HTTP 403 as page-level access denial without failing the search result', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const denied = { ...response('', 'https://publisher.example/article?private=query'), ok: false, status: 403 } as Response;
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response('<li class="b_algo"><h2><a href="https://publisher.example/article?private=query">Publisher article</a></h2><p>Search snippet only</p></li>'))
      .mockResolvedValueOnce(denied);
    try {
      const results = await searchWeb('test', fetcher as typeof fetch);
      expect(results).toHaveLength(1);
      expect(results[0].content).toBeUndefined();
      expect(results[0].snippet).toBe('Search snippet only');
      expect(warning).toHaveBeenCalledWith('[web-search-page-denied]', expect.objectContaining({ status: 403, domain: 'publisher.example', requestHasAuthorization: false }));
      expect(JSON.stringify(warning.mock.calls)).not.toContain('private=query');
    } finally { warning.mockRestore(); }
  });

  it('includes retrieved search material in the outgoing model messages', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(response('<li class="b_algo"><h2><a href="https://example.net/facts">Primary source</a></h2><p>Result snippet</p></li>'))
      .mockResolvedValueOnce(response('<main>Source says the verified fact is 17.</main>', 'https://example.net/facts')) as unknown as typeof fetch;
    try {
      const prepared = await prepareChatMessages({
        body: {}, db: {} as never, rawMessages: [{ role: 'user', content: '@web_search source fact' }], lastUserText: '@web_search source fact',
        botName: 'Test', agent: null, attachments: [], routeConfig: { botId: 'test', botName: 'Test', mode: 'manual', primary: null, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: false, params: { temperature: 0.3, maxTokens: 512 } },
        systemBlocks: [], emitError: vi.fn(), emitToolStep: vi.fn(),
      });
      expect(prepared?.messages.at(-1)?.content).toContain('https://example.net/facts');
      expect(prepared?.messages.at(-1)?.content).toContain('Source says the verified fact is 17.');
    } finally { globalThis.fetch = originalFetch; }
  });

  it('passes real result material to the model context and reports provider failure', async () => {
    const search = vi.fn().mockResolvedValue([{ title: 'Source', url: 'https://example.org/a', domain: 'example.org', snippet: 'snippet', content: 'verified page text' }]);
    const ctx = await runMentionedTools({ text: '@web_search test query', attachments: [], db: {} as never, emitStep: vi.fn(), search });
    expect(search).toHaveBeenCalledWith('test query');
    expect(ctx.contextBlock).toContain('https://example.org/a');
    expect(ctx.contextBlock).toContain('verified page text');
    const failed = await runMentionedTools({ text: '@web_search test query', attachments: [], db: {} as never, emitStep: vi.fn(), search: vi.fn().mockRejectedValue(new Error('HTTP 503')) });
    expect(failed.contextBlock).toBeNull();
    expect(failed.error).toContain('HTTP 503');
  });
});
