import { describe, expect, it, vi } from 'vitest';
import { runMentionedTools } from '../../modules/tools/toolRunner.ts';
import { getRegisteredTool, unregisterTool } from '../../modules/tools/toolRegistry.ts';

describe('AUDIT-013: autoResearch graceful fallback, query extraction & built-in tool protection', () => {
  it('does not hard-abort on autoResearch Bing failure and extracts concise topic query', async () => {
    const search = vi.fn().mockRejectedValue(new Error('Bing returned HTTP 503'));
    const steps: string[] = [];
    const res = await runMentionedTools({
      text: 'Stwórz prezentację na temat energii odnawialnej i zapisz do C:\\Users\\alice\\Desktop\\deck.pptx',
      attachments: [],
      db: {} as never,
      forceWebSearch: true,
      search,
      emitStep: (s) => steps.push(s.kind),
    });
    expect(res.error).toBeUndefined();
    expect(steps).toContain('tool_error');
    const calledQuery = String(search.mock.calls[0]?.[0] ?? '');
    expect(calledQuery).toContain('energii odnawialnej');
    expect(calledQuery).not.toContain('C:\\Users\\alice');
    expect(calledQuery.length).toBeLessThanOrEqual(160);
  });

  it('still fails fatally on explicit @web_search failure', async () => {
    const res = await runMentionedTools({
      text: '@web_search test failure',
      attachments: [],
      db: {} as never,
      search: vi.fn().mockRejectedValue(new Error('HTTP 503')),
      emitStep: () => {},
    });
    expect(res.error).toContain('HTTP 503');
  });

  it('protects built-in registered tools from permanent deletion via unregisterTool', () => {
    expect(getRegisteredTool('research')).toBeTruthy();
    unregisterTool('research');
    expect(getRegisteredTool('research')).toBeTruthy();
  });
});
