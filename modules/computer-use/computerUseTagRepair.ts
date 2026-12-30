import { readComputerToolAttributes } from './computerToolAttributeParser.ts';
import { findTagEnd, parseComputerToolCallsDetailed, type ComputerToolParseResult } from './computerUseToolCalls.ts';
import { safeParseToolArgs } from './toolArgsParser.ts';

/** Completes a missing outer tag only when its existing body is one strict JSON object. */
export function repairCompleteMissingComputerToolClose(
  text: string,
  parsed: ComputerToolParseResult,
  knownNames: ReadonlySet<string>,
): { text: string; parsed: ComputerToolParseResult } | null {
  if (!parsed.errors.some((error) => error.includes('missing its closing tag')) || parsed.errorPosition === undefined) return null;
  const start = parsed.errorPosition;
  const open = /^<(computer_tool|computertool)\b/i.exec(text.slice(start));
  if (!open) return null;
  const tagEnd = findTagEnd(text, start);
  if (tagEnd < 0) return null;
  const opening = text.slice(start + 1, tagEnd);
  const attrs = readComputerToolAttributes(opening.slice(open[1].length));
  if (attrs.invalid || !attrs.name || /\/\s*$/.test(opening)) return null;
  const name = parsed.failedToolName ?? attrs.name.trim();
  if (!knownNames.has(name)) return null;

  const body = text.slice(tagEnd + 1).trim();
  if (attrs.args !== undefined && body) return null;
  const rawArgs = attrs.args ?? body;
  if (!safeParseToolArgs(rawArgs, { strictObject: true, toolName: name }).args) return null;

  const repairedText = `${text}</${open[1]}>`;
  const repaired = parseComputerToolCallsDetailed(repairedText, knownNames);
  return repaired.errors.length === 0 && repaired.calls.length > 0
    ? { text: repairedText, parsed: repaired }
    : null;
}
