import { readComputerToolAttributes } from './computerToolAttributeParser.ts';
import { detectDsmlWrapper } from './dsmlDetection.ts';
import { safeParseToolArgs, type ToolArgsParseResult } from './toolArgsParser.ts';
import { LEAKED_TOOL_NAMES, sanitizeLeakedToolOutput } from './toolTagSanitizer.ts';
export { agentHasAnyComputerPermission, buildComputerUsePromptBlock } from './computerUsePrompt.ts';

const STRICT_JSON_TOOLS = new Set(['presentation_create', 'browser_web_search', 'browser_open_url']);

export interface ParsedComputerToolCall {
  name: string;
  args: Record<string, unknown>;
  originalName?: string;
}
export interface ComputerToolParseResult {
  calls: ParsedComputerToolCall[];
  errors: string[];
  hasToolSyntax: boolean;
  dsmlSyntaxDetected?: boolean;
  errorDetail?: string;
  errorStage?: ToolArgsParseResult['errorStage'];
  failedToolName?: string;
  rawPreviewStart?: string;
  rawPreviewEnd?: string;
  errorPosition?: number;
  safeContext?: string;
  repairedTrailingClosers?: number;
  attributeError?: { tagName: string; reason: string; attributeNames: string[]; missingAttributes: string[]; unsupportedAttributes: string[]; safeContext: string; position: number };
}

export const COMPUTER_TOOL_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  presentationcreate: 'presentation_create',
  presentationinspect: 'presentation_inspect',
  presentationrender_previews: 'presentation_render_previews',
  presentationrenderpreviews: 'presentation_render_previews',
  fsread_file: 'fs_read_file',
});
const OPEN_RE = /<(computer_tool|computertool)\b/gi;

function outsideFencedCode(source: string): string {
  return source.replace(/```[\s\S]*?(?:```|$)/g, (block) => ' '.repeat(block.length)).replace(/`[^`\n]*(?:`|$)/g, (block) => ' '.repeat(block.length));
}

export function findTagEnd(source: string, start: number): number {
  let quote = '';
  for (let i = start + 1; i < source.length; i++) {
    const char = source[i];
    if (quote) { if (char === quote) quote = ''; continue; }
    if (char === '"' || char === "'") quote = char;
    else if (char === '>') return i;
  }
  return -1;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function computerToolCallFingerprint(name: string, args: Record<string, unknown>): string {
  return `${name}:${stableJson(args)}`;
}

function normalizeName(raw: string, knownNames?: ReadonlySet<string>): string | null {
  if (knownNames?.has(raw) || (!knownNames && /^[a-z][a-z0-9_]*$/i.test(raw))) return raw;
  const alias = COMPUTER_TOOL_ALIASES[raw.toLowerCase()];
  return alias && (!knownNames || knownNames.has(alias)) ? alias : null;
}

export function parseComputerToolCallsDetailed(text: string, knownNames?: ReadonlySet<string>): ComputerToolParseResult {
  const source = outsideFencedCode(text);
  const dsml = detectDsmlWrapper(source);
  if (dsml.detected) {
    return {
      calls: [],
      errors: ['Unsupported native DSML tool syntax detected. Use <computer_tool name="EXACT_REGISTERED_NAME">{"key":"value"}</computer_tool> instead.'],
      hasToolSyntax: true,
      dsmlSyntaxDetected: true,
      errorPosition: dsml.position,
      safeContext: dsml.safeContext,
    };
  }
  const calls: ParsedComputerToolCall[] = [];
  const errors: string[] = [];
  let errorDetail: string | undefined;
  let errorStage: ToolArgsParseResult['errorStage'];
  let failedToolName: string | undefined;
  let rawPreviewStart: string | undefined;
  let rawPreviewEnd: string | undefined;
  let errorPosition: number | undefined;
  let safeContext: string | undefined;
  let repairedTrailingClosers = 0;
  let attributeError: ComputerToolParseResult['attributeError'];
  let cursor = 0;
  let syntaxCount = 0;
  OPEN_RE.lastIndex = 0;
  for (let open = OPEN_RE.exec(source); open; open = OPEN_RE.exec(source)) {
    syntaxCount++;
    const start = open.index;
    const tagEnd = findTagEnd(source, start);
    if (tagEnd < 0) { errors.push('A Computer Use tag is incomplete.'); errorPosition = start; break; }
    const opening = source.slice(start + 1, tagEnd);
    const parsedAttrs = readComputerToolAttributes(opening.slice(open[1].length));
    const selfClosing = /\/\s*$/.test(opening);
    if (parsedAttrs.invalid || !parsedAttrs.name) {
      errors.push('A Computer Use tag has missing or unsupported attributes.');
      errorPosition = start;
      attributeError ??= { tagName: open[1], reason: parsedAttrs.reason ?? 'malformed_attribute_syntax', attributeNames: parsedAttrs.attributeNames, missingAttributes: parsedAttrs.missingAttributes, unsupportedAttributes: parsedAttrs.unsupportedAttributes, safeContext: parsedAttrs.safeContext, position: start };
      cursor = tagEnd + 1;
      OPEN_RE.lastIndex = cursor;
      continue;
    }
    const originalName = parsedAttrs.name.trim();
    const name = normalizeName(originalName, knownNames);
    if (!name) {
      const available = knownNames && knownNames.size > 0
        ? ` Available tools: ${[...knownNames].sort().join(', ')}.`
        : '';
      errors.push(`Unknown Computer Use tool "${originalName}".${available}`);
      cursor = tagEnd + 1;
      OPEN_RE.lastIndex = cursor;
      continue;
    }

    let rawArgs = parsedAttrs.args;
    let end = tagEnd + 1;
    if (!selfClosing) {
      const closeRe = /<\/(computer_tool|computertool)\s*>/gi;
      closeRe.lastIndex = end;
      const close = closeRe.exec(source);
      if (!close) { errors.push('A Computer Use tag is missing its closing tag.'); errorPosition = start; failedToolName = name; break; }
      if (close[1].toLowerCase() !== open[1].toLowerCase()) {
        errors.push('Computer Use opening and closing tag names do not match.');
        cursor = close.index + close[0].length;
        OPEN_RE.lastIndex = cursor;
        continue;
      }
      const body = source.slice(end, close.index).trim();
      if (rawArgs !== undefined && body) errors.push(`Arguments for "${originalName}" are ambiguous.`);
      else if (body) rawArgs = body;
      end = close.index + close[0].length;
    }
    if (rawArgs !== undefined) {
      const parsedArgs = safeParseToolArgs(rawArgs, { strictObject: STRICT_JSON_TOOLS.has(name), toolName: name });
      if (!parsedArgs.args) {
        const detail = parsedArgs.errorDetail ? ` ${parsedArgs.errorDetail}` : '';
        errors.push(`Arguments for "${originalName}" are not a valid JSON object.${detail}`);
        errorPosition ??= parsedArgs.errorPosition !== undefined ? start + parsedArgs.errorPosition : start;
        if (!errorDetail) {
          errorDetail = parsedArgs.errorDetail;
          errorStage = parsedArgs.errorStage;
          failedToolName = name;
          rawPreviewStart = parsedArgs.rawPreviewStart;
          rawPreviewEnd = parsedArgs.rawPreviewEnd;
          safeContext = parsedArgs.safeContext;
        }
      } else {
        repairedTrailingClosers += parsedArgs.repairedTrailingClosers ?? 0;
        calls.push({ name, originalName, args: parsedArgs.args });
      }
    } else {
      calls.push({ name, originalName, args: {} });
    }
    cursor = end;
    OPEN_RE.lastIndex = Math.max(OPEN_RE.lastIndex, cursor);
  }
  return { calls, errors, hasToolSyntax: syntaxCount > 0, errorDetail, errorStage, failedToolName, rawPreviewStart, rawPreviewEnd, errorPosition, safeContext, repairedTrailingClosers: repairedTrailingClosers || undefined, attributeError };
}

export function hasIncompleteComputerToolTag(text: string): boolean {
  if (!text) return false;
  const source = outsideFencedCode(text);
  OPEN_RE.lastIndex = 0;
  for (let open = OPEN_RE.exec(source); open; open = OPEN_RE.exec(source)) {
    const tagEnd = findTagEnd(source, open.index);
    if (tagEnd < 0) return true;
    const opening = source.slice(open.index + 1, tagEnd);
    if (!/\/\s*$/.test(opening)) {
      const closeRe = /<\/(computer_tool|computertool)\s*>/gi;
      closeRe.lastIndex = tagEnd + 1;
      if (!closeRe.exec(source)) return true;
    }
  }
  return false;
}

export function parseComputerToolCalls(text: string): ParsedComputerToolCall[] {
  return parseComputerToolCallsDetailed(text).calls.map(({ name, args }) => ({ name, args }));
}

export function stripComputerToolTags(text: string): string {
  const mask = outsideFencedCode(text);
  const ranges: Array<[number, number]> = [];
  const open = /<(computer_tool|computertool)\b/gi;
  for (let match = open.exec(mask); match; match = open.exec(mask)) {
    const tagEnd = findTagEnd(mask, match.index);
    let end = tagEnd < 0 ? text.length : tagEnd + 1;
    if (tagEnd >= 0 && !/\/\s*>$/.test(mask.slice(match.index, end))) {
      const close = /<\/(computer_tool|computertool)\s*>/gi;
      close.lastIndex = end;
      const closing = close.exec(mask);
      end = closing ? closing.index + closing[0].length : text.length;
    }
    ranges.push([match.index, end]);
    open.lastIndex = end;
  }
  for (const [start, end] of ranges.reverse()) text = text.slice(0, start) + text.slice(end);
  return sanitizeLeakedToolOutput(text);
}

const STREAM_HIDE_TAGS = LEAKED_TOOL_NAMES;

export class ComputerToolTagStreamFilter {
  private pending = '';
  private hiding = false;
  private hidingTag = '';

  reset(): void { this.pending = ''; this.hiding = false; this.hidingTag = ''; }

  push(chunk: string): string {
    let input = this.pending + chunk;
    this.pending = '';
    let visible = '';
    while (input) {
      if (this.hiding) {
        const low = input.toLowerCase();
        const closeToken = `</${this.hidingTag}`;
        const badCloseToken = `\\</${this.hidingTag}`;
        const iBad = low.indexOf(badCloseToken);
        const iGood = low.indexOf(closeToken);
        const close = iBad >= 0 && (iGood < 0 || iBad <= iGood) ? iBad : iGood;
        if (close < 0) {
          const keep = this.suffixLength(low, [closeToken, badCloseToken]);
          this.pending = keep ? input.slice(-keep) : '';
          return visible;
        }
        const closeEnd = input.indexOf('>', close);
        if (closeEnd < 0) { this.pending = input.slice(close); return visible; }
        input = input.slice(closeEnd + 1);
        this.hiding = false;
        this.hidingTag = '';
        continue;
      }
      const low = input.toLowerCase();
      const candidates = STREAM_HIDE_TAGS.flatMap((tag) => {
        const pos = low.indexOf(`<${tag}`);
        return pos >= 0 && /[\s/>]/.test(low[pos + tag.length + 1] ?? '') ? [{ tag, pos }] : [];
      }).sort((a, b) => a.pos - b.pos);
      const found = candidates[0];
      if (found) {
        visible += input.slice(0, found.pos);
        const tagEnd = findTagEnd(input, found.pos);
        if (tagEnd < 0) { this.pending = input.slice(found.pos); return visible; }
        const tagText = input.slice(found.pos, tagEnd + 1);
        input = input.slice(tagEnd + 1);
        if (!/\/\s*>$/.test(tagText)) { this.hiding = true; this.hidingTag = found.tag; }
        continue;
      }
      const keep = this.suffixLength(low, STREAM_HIDE_TAGS.map((tag) => `<${tag}`));
      visible += keep ? input.slice(0, -keep) : input;
      if (keep) this.pending = input.slice(-keep);
      if (!visible) return '';
      if (!/\S/.test(visible)) return visible;
      const stripped = visible.replace(/\\?<\/?(?:doc_create|doc_read|doc_edit|computer_tool|computertool|presentation_create|presentation_inspect|fs_write_file|fs_read_file)\s*>/gi, '');
      return sanitizeLeakedToolOutput(stripped) ? stripped : '';
    }
    return visible.replace(/\\?<\/?(?:doc_create|doc_read|doc_edit|computer_tool|computertool|presentation_create|presentation_inspect|fs_write_file|fs_read_file)\s*>/gi, '');
  }

  finish(): { text: string; incompleteTag: boolean } {
    const incompleteTag = this.hiding || STREAM_HIDE_TAGS.some((t) => new RegExp(`\\\\?<\\/?${t}\\b`, 'i').test(this.pending));
    const text = incompleteTag ? '' : sanitizeLeakedToolOutput(this.pending);
    this.pending = ''; this.hiding = false; this.hidingTag = '';
    return { text, incompleteTag };
  }

  private suffixLength(value: string, markers: string[]): number {
    for (let len = Math.min(value.length, Math.max(...markers.map((m) => m.length))); len > 0; len--) {
      const suffix = value.slice(-len);
      if (markers.some((marker) => marker.startsWith(suffix))) return len;
    }
    return 0;
  }
}

