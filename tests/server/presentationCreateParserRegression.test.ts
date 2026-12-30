import { describe, expect, it } from 'vitest';
import {
  parseComputerToolCallsDetailed,
} from '../../modules/computer-use/computerUseToolCalls.ts';
import { PRESENTATION_TOOLS } from '../../modules/presentations/presentationTools.ts';
import { safeParseToolArgs } from '../../modules/computer-use/toolArgsParser.ts';
import { validateToolArgs } from '../../modules/computer-use/toolSchemaValidator.ts';

const createSchema = PRESENTATION_TOOLS.find((t) => t.name === 'presentation_create')!.inputSchema;
const KNOWN = new Set(['presentation_create', 'browser_web_search', 'presentation_inspect']);

function buildPresentationArgs(targetMinBytes: number): Record<string, unknown> {
  const baseBody =
    'Analiza wskaźników efektywności (ąęćłńóśźż), cytat "kluczowy wynik" oraz linia druga:\n' +
    'Weryfikacja zagnieżdżonej struktury danych i poprawności serializacji JSON.';
  const slides: Array<Record<string, unknown>> = [
    {
      layout: 'hero',
      title: 'Raport "NEXUS" — pełny test serializacji (ąęćłńóśźż)',
      subtitle: 'Wiersz 1: test dużego payloadu\nWiersz 2: poprawne escapowanie \\"cudzysłowów\\".',
      highlights: ['Payload > 20 KB', 'Polskie znaki', 'Strict JSON'],
    },
  ];
  let idx = 2;
  while (JSON.stringify({ outputPath: 'D:\\out\\deck.pptx', applyEffects: true, spec: { title: 'Test', plan: { topic: 'T', coreThesis: 'C' }, slides } }).length < targetMinBytes) {
    slides.push({
      layout: 'cards',
      title: `Slajd ${idx}: Element "testowy" (ąęćłńóśźż)`,
      cards: [
        { badge: `ETAP ${idx}`, title: `Karta ${idx}.1 — "Nagłówek"`, body: `${baseBody} [sekcja ${idx}.1]` },
        { badge: `KROK ${idx}`, title: `Karta ${idx}.2 — Weryfikacja`, body: `${baseBody} [sekcja ${idx}.2]` },
        { badge: 'QA', title: `Karta ${idx}.3 — Geometria`, body: `${baseBody} [sekcja ${idx}.3]` },
        { badge: 'PL', title: `Karta ${idx}.4 — Znaki`, body: `${baseBody} [sekcja ${idx}.4]` },
      ],
    });
    idx += 1;
  }
  return {
    outputPath: 'D:\\out\\large-presentation.pptx',
    applyEffects: true,
    spec: {
      title: 'Duża prezentacja testowa',
      theme: 'executive_navy',
      plan: {
        topic: 'Test dużego payloadu JSON',
        coreThesis: 'Dokładnie jeden poprawny obiekt JSON przechodzi parser i walidację schematu.',
        language: 'pl',
      },
      slides,
    },
  };
}

describe('presentation_create strict JSON parser regressions', () => {
  it('accepts valid presentation_create payloads > 20 KB and ~27 KB through real parser and schema', () => {
    for (const minSize of [21_000, 26_700]) {
      const payload = buildPresentationArgs(minSize);
      const json = JSON.stringify(payload);
      expect(json.length).toBeGreaterThanOrEqual(minSize);

      const direct = safeParseToolArgs(json, { strictObject: true, toolName: 'presentation_create' });
      expect(direct.args).toEqual(payload);
      expect(direct.errorDetail).toBeUndefined();

      const tag = `<computer_tool name="presentation_create">${json}</computer_tool>`;
      const parsed = parseComputerToolCallsDetailed(tag, KNOWN);
      expect(parsed.errors).toEqual([]);
      expect(parsed.calls).toHaveLength(1);
      expect(parsed.calls[0].name).toBe('presentation_create');
      expect(parsed.calls[0].args).toEqual(payload);

      const schemaCheck = validateToolArgs(createSchema, parsed.calls[0].args);
      expect(schemaCheck.valid, schemaCheck.errors.join(' ')).toBe(true);
    }
  });

  it('accepts valid payload wrapped in <args>...</args> with surrounding whitespace/newlines', () => {
    const payload = buildPresentationArgs(2_000);
    const json = JSON.stringify(payload);
    const tag = `<computer_tool name="presentation_create">\n<args>\n${json}\n</args>\n</computer_tool>`;
    const parsed = parseComputerToolCallsDetailed(tag, KNOWN);
    expect(parsed.errors).toEqual([]);
    expect(parsed.calls).toHaveLength(1);
    expect(validateToolArgs(createSchema, parsed.calls[0].args).valid).toBe(true);
  });

  it('preserves Polish diacritics, escaped quotes, newlines, and nested objects/arrays', () => {
    const payload = {
      outputPath: 'D:\\out\\pl.pptx',
      applyEffects: false,
      spec: {
        title: 'Zażółć gęślą jaźń — "test" \\ znak',
        plan: {
          topic: 'Polskie znaki ĄĆĘŁŃÓŚŹŻ',
          coreThesis: 'Linia 1\nLinia 2 z "cytatem" i \\ ukośnikiem.',
          slideOutline: [{ slideNumber: 1, layout: 'comparison', purpose: 'Cel', keyMessage: 'Wniosek' }],
        },
        slides: [
          {
            layout: 'comparison',
            title: 'Porównanie "A" vs "B"',
            columns: [
              { heading: 'Wariant A', subtitle: 'Opis\nz nową linią', points: ['Punkt "1"', 'Punkt 2 (ąęćłńóśźż)'] },
              { heading: 'Wariant B', points: ['Punkt 3', 'Punkt 4'], highlight: true },
            ],
          },
        ],
      },
    };
    const json = JSON.stringify(payload);
    const parsed = parseComputerToolCallsDetailed(`<computer_tool name="presentation_create">${json}</computer_tool>`, KNOWN);
    expect(parsed.errors).toEqual([]);
    expect(parsed.calls[0].args).toEqual(payload);
    expect(validateToolArgs(createSchema, parsed.calls[0].args).valid).toBe(true);
  });

  it('rejects trailing text after valid JSON with position and length diagnostics', () => {
    const json = JSON.stringify(buildPresentationArgs(26_650));
    const raw = `${json} extra`;
    const direct = safeParseToolArgs(raw, { strictObject: true, toolName: 'presentation_create' });
    expect(direct.args).toBeNull();
    expect(direct.errorPosition).toBe(json.length + 1);
    expect(direct.errorDetail).toMatch(/Unexpected non-whitespace character after JSON at position \d+ \(JSON ended at \d+, total length \d+\)/);

    const parsed = parseComputerToolCallsDetailed(`<computer_tool name="presentation_create">${raw}</computer_tool>`, KNOWN);
    expect(parsed.calls).toHaveLength(0);
    expect(parsed.errors[0]).toMatch(/Unexpected non-whitespace character after JSON at position/);
    expect(parsed.safeContext).toBeTruthy();
  });

  it('repairs single extra closing brace, rejects double closing braces and stray closing </args> tag after valid JSON', () => {
    const json = JSON.stringify(buildPresentationArgs(1_000));
    const singleExtra = safeParseToolArgs(`${json}}`, { strictObject: true, toolName: 'presentation_create' });
    expect(singleExtra.args).not.toBeNull();
    expect(singleExtra.repairedTrailingClosers).toBe(1);

    const extraBrace = parseComputerToolCallsDetailed(`<computer_tool name="presentation_create">${json}}}</computer_tool>`, KNOWN);
    expect(extraBrace.calls).toHaveLength(0);
    expect(extraBrace.errors[0]).toMatch(/Unexpected closing bracket "\}" after JSON at position/);

    const strayCloseArgs = parseComputerToolCallsDetailed(`<computer_tool name="presentation_create">${json}</args></computer_tool>`, KNOWN);
    expect(strayCloseArgs.calls).toHaveLength(0);
    expect(strayCloseArgs.errors[0]).toMatch(/Unexpected tag marker after JSON at position/);
  });

  it('rejects two concatenated JSON objects', () => {
    const one = JSON.stringify({ outputPath: 'a.pptx', applyEffects: true, spec: { title: 'A', plan: { topic: 'T', coreThesis: 'C' }, slides: [{ layout: 'hero', title: 'S' }] } });
    const parsed = parseComputerToolCallsDetailed(`<computer_tool name="presentation_create">${one}${one}</computer_tool>`, KNOWN);
    expect(parsed.calls).toHaveLength(0);
    expect(parsed.errors[0]).toMatch(/Multiple top-level JSON values/);
    expect(parsed.errorPosition).toBe(one.length);
  });

  it('rejects truncated JSON and missing closing </args> wrapper', () => {
    const json = JSON.stringify(buildPresentationArgs(5_000));
    const truncated = json.slice(0, json.length - 25);
    const parsedTrunc = parseComputerToolCallsDetailed(`<computer_tool name="presentation_create">${truncated}</computer_tool>`, KNOWN);
    expect(parsedTrunc.calls).toHaveLength(0);
    expect(parsedTrunc.errors[0]).toMatch(/incomplete/i);

    const missingCloseArgs = parseComputerToolCallsDetailed(`<computer_tool name="presentation_create"><args>${json}</computer_tool>`, KNOWN);
    expect(missingCloseArgs.calls).toHaveLength(0);
    expect(missingCloseArgs.errors[0]).toMatch(/requires exactly one JSON object/i);
  });

  it('handles multiple tool calls in a single response identically across parser entrypoints', () => {
    const search = '<computer_tool name="browser_web_search">{"query":"NEXUS prezentacje"}</computer_tool>';
    const pres = `<computer_tool name="presentation_create">${JSON.stringify(buildPresentationArgs(1_500))}</computer_tool>`;
    const parsed = parseComputerToolCallsDetailed(`${search}\n${pres}`, KNOWN);
    expect(parsed.errors).toEqual([]);
    expect(parsed.calls.map((c) => c.name)).toEqual(['browser_web_search', 'presentation_create']);

    const badPres = `<computer_tool name="presentation_create">${JSON.stringify(buildPresentationArgs(1_500))}}} </computer_tool>`;
    const mixed = parseComputerToolCallsDetailed(`${search}\n${badPres}`, KNOWN);
    expect(mixed.errors.length).toBeGreaterThan(0);
    expect(mixed.errors[0]).toMatch(/closing bracket "\}"/);
    expect(mixed.failedToolName).toBe('presentation_create');
    expect(mixed.calls.map((c) => c.name)).toEqual(['browser_web_search']);
  });
});
