import { describe, expect, it } from 'vitest';
import { ComputerToolTagStreamFilter, computerToolCallFingerprint, parseComputerToolCallsDetailed, stripComputerToolTags } from '../../modules/computer-use/computerUseToolCalls.ts';
import { PRESENTATION_TOOLS } from '../../modules/presentations/presentationTools.ts';
import { getRegisteredTool } from '../../modules/tools/toolRegistry.ts';
import { normalizeSchemaEnumCase, safeParseToolArgs } from '../../modules/computer-use/toolArgsParser.ts';
import { COMPUTER_USE_TAG_SYNTAX } from '../../modules/computer-use/computerUsePrompt.ts';

describe('Computer Use tag contract', () => {
  const names = new Set(['presentation_create', 'presentation_inspect', 'presentation_render_previews', 'fs_read_file']);
  const args = { outputPath: 'C:\\work\\deck.pptx', spec: { title: 'T', plan: { topic: 'N', coreThesis: 'M' }, slides: [{ layout: 'hero', title: 'T' }] }, applyEffects: true };

  it('normalizes only explicit aliases and preserves the complete argument payload', () => {
    const raw = `<computertool name="presentationcreate" args='${JSON.stringify(args)}' />`;
    const parsed = parseComputerToolCallsDetailed(raw, names);
    expect(parsed.errors).toEqual([]);
    expect(parsed.calls).toEqual([{ name: 'presentation_create', originalName: 'presentationcreate', args }]);
  });

  it('accepts registered exact names before considering an alias', () => {
    const raw = `<computer_tool name="fs_read_file" args='{"path":"C:/work/a.txt"}' />`;
    expect(parseComputerToolCallsDetailed(raw, names).calls[0].name).toBe('fs_read_file');
    expect(parseComputerToolCallsDetailed('<computertool name="presentationcreate" args="{}" />', new Set(['presentation_inspect'])).errors[0]).toMatch(/Unknown/);
    expect(parseComputerToolCallsDetailed('<computer_tool name="presentationrender_previews" args="{}" /><computer_tool name="fsread_file" args="{}" />', names).calls.map((call) => call.name)).toEqual(['presentation_render_previews', 'fs_read_file']);
    expect(computerToolCallFingerprint('fs_read_file', { b: 2, a: 1 })).toBe(computerToolCallFingerprint('fs_read_file', { a: 1, b: 2 }));
  });

  it('rejects invalid JSON, mismatched closing tags, incomplete tags, and unknown tools', () => {
    for (const raw of [
      '<computer_tool name="presentation_create" args="{bad}" />',
      '<computer_tool name="presentation_create">{}</computertool>',
      '<computer_tool name="presentation_create" args="{}">',
      '<computertool name="not_registered" args="{}" />',
    ]) {
      const parsed = parseComputerToolCallsDetailed(raw, names);
      expect(parsed.errors.length).toBeGreaterThan(0);
      expect(parsed.calls).toEqual([]);
    }
  });

  it('reports missing and unsupported attributes without recording argument values', () => {
    const missing = parseComputerToolCallsDetailed('<computer_tool args="{}" />', names);
    expect(missing.attributeError).toMatchObject({ reason: 'missing_name', attributeNames: ['args'], missingAttributes: ['name'], unsupportedAttributes: [] });
    const unsupported = parseComputerToolCallsDetailed('<computer_tool name="fs_read_file" args="{}" mode="fast" />', names);
    expect(unsupported.attributeError).toMatchObject({ reason: 'unsupported_attributes', attributeNames: ['name', 'args', 'mode'], unsupportedAttributes: ['mode'] });
    expect(unsupported.attributeError?.safeContext).not.toContain('fs_read_file');
    expect(unsupported.calls).toEqual([]);
  });

  it('uses the paired JSON body to preserve apostrophes, quotes, Windows paths, and URL parameters', () => {
    const expected = { path: "C:\\work\\don't.txt", url: 'https://example.com/?q=a+b&x=1', note: 'say "hello"' };
    const raw = `<computer_tool name="fs_read_file">${JSON.stringify(expected)}</computer_tool>`;
    const parsed = parseComputerToolCallsDetailed(raw, names);
    expect(parsed.errors).toEqual([]);
    expect(parsed.calls[0].args).toEqual(expected);
  });

  it('gives the model a parser-compatible syntax example and rejects additional attributes', () => {
    expect(COMPUTER_USE_TAG_SYNTAX).toContain('<computer_tool name="EXACT_REGISTERED_NAME">JSON_OBJECT</computer_tool>');
    expect(COMPUTER_USE_TAG_SYNTAX).toContain('do not put JSON in an args attribute');
    expect(parseComputerToolCallsDetailed('<computer_tool name="fs_read_file" extra="x">{"path":"a"}</computer_tool>', names).calls).toEqual([]);
  });

  it('identifies the legacy args-attribute apostrophe ambiguity and never dispatches it', () => {
    const raw = `<computer_tool name="fs_read_file" args='{"path":"C:/work/don't.txt"}' />`;
    const parsed = parseComputerToolCallsDetailed(raw, names);
    expect(parsed.calls).toEqual([]);
    expect(parsed.hasToolSyntax).toBe(true);
    expect(parsed.errors[0]).toBe('A Computer Use tag is incomplete.');
  });

  it('ignores tool-looking text in code and strips only executable tags', () => {
    const text = 'Use `<computer_tool name="x" />` as an example.\n```xml\n<computer_tool name="y" />\n```\n<computer_tool name="fs_read_file" args=\'{"path":"a"} \' />';
    expect(parseComputerToolCallsDetailed(text, names).calls).toHaveLength(1);
    const stripped = stripComputerToolTags(text);
    expect(stripped).toContain('```xml\n<computer_tool name="y" />\n```');
    expect(stripped).not.toContain('name="fs_read_file"');
    expect(parseComputerToolCallsDetailed('`<computertool name="presentationcreate" args="{}" />', names).calls).toEqual([]);
  });

  it('redacts split tags before they can be streamed and keeps fenced examples', () => {
    const filter = new ComputerToolTagStreamFilter();
    const visible = [
      filter.push('Start <compute'),
      filter.push('rtool name="presentationcreate" args=\'{"spec":{}}\''),
      filter.push(' /> end\n```xml\n<computer_tool name="example" />\n```'),
      filter.finish().text,
    ].join('');
    expect(visible).toBe('Start  end\n```xml\n\n```');
  });

  it('keeps Presentation Create as the canonical schema in both registries', () => {
    const createSchema = PRESENTATION_TOOLS.find((tool) => tool.name === 'presentation_create')!.inputSchema;
    const universal = getRegisteredTool('presentation')!;
    expect(createSchema.required).toEqual(['outputPath', 'spec', 'applyEffects']);
    expect(universal.inputSchema).toBe(createSchema);
    expect(universal.requiredParams).toBe(createSchema.required);
  });

  it('parses args blocks while preserving Windows paths, URL query data, and quotes', () => {
    const raw = '<args>{"browser":"Chrome","exe":"C:\\Program Files\\Google\\Chrome.exe","url":"https://example.com/search?q=a+b&x=1","note":"say \\\"hi\\\""}</args>';
    expect(safeParseToolArgs(raw).args).toEqual({ browser: 'Chrome', exe: 'C:\\Program Files\\Google\\Chrome.exe', url: 'https://example.com/search?q=a+b&x=1', note: 'say "hi"' });
    expect(safeParseToolArgs('{"url":"https\\://example.com/?q=a+b&x=1"}').args?.url).toBe('https://example.com/?q=a+b&x=1');
    expect(safeParseToolArgs('{"url":"bad\\q"}').args?.url).toBe('bad\\q');
  });

  it('requires exactly one complete JSON object for presentation_create', () => {
    const valid = { outputPath: 'C:/tests/deck.pptx', spec: { title: 'Dots', slides: [{ layout: 'hero', title: 'One' }] }, applyEffects: true };
    const parsed = parseComputerToolCallsDetailed(`<computer_tool name="presentation_create">${JSON.stringify(valid)}</computer_tool>`, names);
    expect(parsed.errors).toEqual([]);
    expect(parsed.calls[0]?.args).toEqual(valid);

    const trailingText = parseComputerToolCallsDetailed(`<computer_tool name="presentation_create">${JSON.stringify(valid)} extra</computer_tool>`, names);
    expect(trailingText.calls).toEqual([]);
    expect(trailingText.errors[0]).toContain('Unexpected non-whitespace character after JSON');
    expect(trailingText.errorPosition).toBeGreaterThan(JSON.stringify(valid).length - 1);

    const twoObjects = parseComputerToolCallsDetailed(`<computer_tool name="presentation_create">${JSON.stringify(valid)} ${JSON.stringify(valid)}</computer_tool>`, names);
    expect(twoObjects.calls).toEqual([]);
    expect(twoObjects.errors[0]).toContain('Multiple top-level JSON values');
  });

  it('keeps all slides in a large valid presentation payload without truncation', () => {
    const manySlides = Array.from({ length: 30 }, (_, i) => ({ layout: 'hero', title: `Slajd ${i + 1}`, content: `Treść slajdu ${i + 1}` }));
    const large = { outputPath: 'C:/tests/30-slides.pptx', spec: { title: 'Test', plan: { topic: 'Test', coreThesis: 'Thesis' }, slides: manySlides }, applyEffects: true };
    const parsed = parseComputerToolCallsDetailed(`<computer_tool name="presentation_create">${JSON.stringify(large)}</computer_tool>`, names);
    expect(parsed.errors).toEqual([]);
    expect((parsed.calls[0]?.args.spec as { slides: unknown[] }).slides).toHaveLength(30);
    expect(parsed.calls[0]?.args).toEqual(large);
  });

  it('normalizes browser enum case only against the dynamically discovered schema', () => {
    const schema = { type: 'object', properties: { browser: { type: 'string', enum: ['auto', 'chrome', 'edge'] } } };
    expect(normalizeSchemaEnumCase({ browser: 'Chrome', port: 9222 }, schema, 'browser')).toEqual({ browser: 'chrome', port: 9222 });
    expect(normalizeSchemaEnumCase({ browser: 'Edge' }, schema, 'browser').browser).toBe('edge');
    expect(normalizeSchemaEnumCase({ browser: 'auto' }, schema, 'browser').browser).toBe('auto');
    expect(normalizeSchemaEnumCase({ browser: 'Firefox' }, schema, 'browser').browser).toBe('Firefox');
  });
});
