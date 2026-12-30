const DOC_REQUEST_RE = /\b(raport|dokument|pdf|docx|xlsx|excel|arkusz|whitepaper|briefing|report|document)\b/i;

export function isDocumentRequest(text: string): boolean {
  return DOC_REQUEST_RE.test(text);
}

export function buildDocumentDirective(userPrompt: string, groundingContext?: string | null): string {
  const today = new Date().toISOString().slice(0, 10);
  const lines = [
    '## DOCUMENT DESIGN ENGINE 2.0 DIRECTIVE',
    `TODAY'S DATE: ${today}`,
    'When calling `doc_create`, produce a consulting-grade structured report:',
    '- Always set `theme` (`executive_navy`, `editorial_warm`, `tech_slate`, `emerald_modern`, or `crimson_bold`).',
    '- Include `cover`: `{ enabled: true, badge, subtitle, date }` for multi-section reports.',
    '- Use `sections[]` to interleave blocks cleanly (never dump all headings together at the top):',
    '  - `heading`, `paragraph`, `bullets`, `table`, `kpi_row`, `callout` (`insight`|`warning`|`decision`|`risk`),',
    '  - `chart` (`{ type: "chart", chartType: "bar", title: "...", labels: ["A", "B"], values: [10, 20] }` — also `barh`|`line`|`donut`|`grouped_bar`),',
    '  - `diagram` (`{ type: "diagram", title, caption, lanes: [{ label, color?, nodes: [{ title, subtitle?, highlight? }] }] }`),',
    '  - `card_grid` (`{ type: "card_grid", caption?, cards: [{ title, color?, badge?, items: [] }] }`),',
    '  - `sources` (`{ type: "sources", heading?, items: [{ id: "1", title: "...", url: "https://..." }] }`),',
    '  - `page_break`.',
    '- Use Polish UTF-8 characters properly when writing in Polish.',
  ];
  if (groundingContext?.trim()) {
    lines.push(
      '- **GROUNDING REQUIREMENT:** `@web_search` results are already provided in GROUNDING CONTEXT. Do NOT repeat `browser_web_search` with a generic query (e.g. just `"ChatGPT"`). Use the verified facts, dates, and real URLs from GROUNDING CONTEXT. Cite them inline as `[1]`, `[2]` and list them in a final `sources` section. Never invent dates, prices, or plans.',
    );
  }
  lines.push(`User request focus: ${userPrompt.slice(0, 240)}`);
  return lines.join('\n');
}
