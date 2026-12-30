import { describe, expect, it } from 'vitest';
import { parseComputerToolCallsDetailed } from '../../modules/computer-use/computerUseToolCalls.ts';
import { repairCompleteMissingComputerToolClose } from '../../modules/computer-use/computerUseTagRepair.ts';

const KNOWN = new Set(['browser_web_search', 'presentation_create']);

describe('deterministic completion of a missing Computer Use closing tag', () => {
  it('adds only the outer closing tag when the JSON object is already complete', () => {
    const raw = 'Pracuję. <computer_tool name="browser_web_search">{"query":"NEXUS","maxResults":3}';
    const parsed = parseComputerToolCallsDetailed(raw, KNOWN);
    const repaired = repairCompleteMissingComputerToolClose(raw, parsed, KNOWN);

    expect(repaired?.text).toBe(`${raw}</computer_tool>`);
    expect(repaired?.parsed.errors).toEqual([]);
    expect(repaired?.parsed.calls).toEqual([{ name: 'browser_web_search', originalName: 'browser_web_search', args: { query: 'NEXUS', maxResults: 3 } }]);
  });

  it('preserves preceding complete calls and closes only the final complete tag', () => {
    const first = '<computer_tool name="browser_web_search">{"query":"one"}</computer_tool>';
    const raw = `${first}\n<computer_tool name="browser_web_search">{"query":"two"}`;
    const parsed = parseComputerToolCallsDetailed(raw, KNOWN);
    const repaired = repairCompleteMissingComputerToolClose(raw, parsed, KNOWN);

    expect(repaired?.parsed.calls.map((call) => call.args.query)).toEqual(['one', 'two']);
  });

  it('does not repair truncated JSON, trailing prose, unknown tools, or an unfinished opening tag', () => {
    const cases = [
      '<computer_tool name="browser_web_search">{"query":"NEXUS"',
      '<computer_tool name="browser_web_search">{"query":"NEXUS"} dodatkowy tekst',
      '<computer_tool name="unknown_tool">{"query":"NEXUS"}',
      '<computer_tool name="browser_web_search"',
    ];
    for (const raw of cases) {
      const parsed = parseComputerToolCallsDetailed(raw, KNOWN);
      expect(repairCompleteMissingComputerToolClose(raw, parsed, KNOWN)).toBeNull();
    }
  });

  it('does not change JSON arguments or repair an already closed tag', () => {
    const raw = '<computer_tool name="presentation_create">{"outputPath":"C:/test.pptx","spec":{"title":"Żółć"}}</computer_tool>';
    const parsed = parseComputerToolCallsDetailed(raw, KNOWN);
    expect(repairCompleteMissingComputerToolClose(raw, parsed, KNOWN)).toBeNull();
    expect(parsed.calls[0].args).toEqual({ outputPath: 'C:/test.pptx', spec: { title: 'Żółć' } });
  });
});
