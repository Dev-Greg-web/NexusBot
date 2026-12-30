  export interface ToolArgsParseResult {
    args: Record<string, unknown> | null;
    errorDetail?: string;
    errorStage?: 'direct_parse' | 'after_cleanup' | 'not_object' | 'double_serialized';
    errorPosition?: number;
    safeContext?: string;
    rawPreviewStart?: string;
    rawPreviewEnd?: string;
    repairedTrailingClosers?: number;
  }

  const SECRET_MASK_RE = /\b(sk-[a-zA-Z0-9_-]{8,}|AIza[0-9A-Za-z_-]{8,}|Bearer\s+[a-zA-Z0-9._-]{8,})\b/g;

  function extractJsonErrorPosition(message: string): number | undefined {
    const m = message.match(/\bposition\s+(\d+)\b/i);
    if (!m) return undefined;
    const n = Number(m[1]);
    return Number.isInteger(n) && n >= 0 ? n : undefined;
  }

  function buildSafeContext(source: string, position?: number): string {
    const start = position !== undefined ? Math.max(0, position - 25) : 0;
    const end = position !== undefined ? Math.min(source.length, position + 25) : Math.min(source.length, 60);
    return source.slice(start, end).replace(SECRET_MASK_RE, '[REDACTED]').replace(/\r?\n/g, '\\n');
  }

  function asPlainObject(value: unknown): Record<string, unknown> | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  function escapeControlCharsInStrings(source: string): string {
    let out = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (inString) {
        if (escaped) {
          out += ch;
          escaped = false;
          continue;
        }
        if (ch === '\\') {
          out += ch;
          escaped = true;
          continue;
        }
        if (ch === '"') {
          out += ch;
          inString = false;
          continue;
        }
        if (ch === '\n') { out += '\\n'; continue; }
        if (ch === '\r') { out += '\\r'; continue; }
        if (ch === '\t') { out += '\\t'; continue; }
        if (ch.charCodeAt(0) < 0x20) { out += ' '; continue; }
        out += ch;
      } else {
        if (ch === '"') inString = true;
        out += ch;
      }
    }
    return out;
  }

  function cleanJsonCandidate(raw: string): string {
    let s = raw.trim();
    const argsBlock = s.match(/^<args\s*>([\s\S]*?)<\/args\s*>$/i);
    if (argsBlock) s = argsBlock[1].trim();
    // Strip optional markdown code fences (```json ... ``` or ``` ... ```)
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    // Trim any stray text before first '{' and after last '}'
    const firstBrace = s.indexOf('{');
    const lastBrace = s.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      s = s.slice(firstBrace, lastBrace + 1);
    }
    // Replace typographic quotes („ ” “) which break JSON string literals
    s = s.replace(/[\u201E\u201D\u201C]/g, "'");
    // Escape raw control characters (\r, \n, \t) inside JSON string values
    s = escapeControlCharsInStrings(s);
    // Strip trailing commas before } or ]
    s = s.replace(/,\s*([}\]])/g, '$1');
    return s;
  }

  function strictJsonObject(raw: string, toolName = 'tool'): ToolArgsParseResult {
    let source = raw.trim();
    const wrapper = source.match(/^<args\s*>([\s\S]*?)<\/args\s*>$/i);
    if (wrapper) source = wrapper[1].trim();
    const fail = (errorDetail: string, errorPosition?: number, errorStage: ToolArgsParseResult['errorStage'] = 'direct_parse'): ToolArgsParseResult => ({
      args: null,
      errorStage,
      errorDetail,
      errorPosition,
      safeContext: buildSafeContext(source, errorPosition),
      rawPreviewStart: raw.slice(0, 200),
      rawPreviewEnd: raw.slice(-200),
    });
    if (!source) return fail(`${toolName} requires a non-empty JSON object.`);
    if (source.startsWith('"')) {
      try {
        if (typeof JSON.parse(source) === 'string') {
          return fail('Double-serialized JSON string detected; expected a JSON object, not a quoted JSON string.', 0, 'double_serialized');
        }
      } catch { /* fall through to syntax error */ }
    }
    if (!source.startsWith('{')) return fail(`${toolName} requires exactly one JSON object.`);

    let depth = 0;
    let inString = false;
    let escaped = false;
    let objectEnd = -1;
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') {
        depth--;
        if (depth < 0) return fail(`Unexpected closing bracket in ${toolName} JSON.`, i);
        if (depth === 0) { objectEnd = i; break; }
      }
    }
    if (objectEnd < 0) return fail(`${toolName} JSON object is incomplete.`);
    const trailing = source.slice(objectEnd + 1);
    const extraIndex = trailing.search(/\S/);
    if (extraIndex >= 0) {
      const trimmedTrailing = trailing.trim();
      // Bezpieczna naprawa: TYLKO gdy [0..objectEnd] to już jeden poprawny obiekt JSON,
      // a po nim zostało wyłącznie dokładnie jedno nadmiarowe "}"
      if (trimmedTrailing === '}') {
        try {
          const parsed: unknown = JSON.parse(source.slice(0, objectEnd + 1));
          const object = asPlainObject(parsed);
          if (object) {
            console.warn('[tool-args-repaired]', {
              tool: toolName,
              repairedTrailingClosers: 1,
              jsonEnd: objectEnd + 1,
              totalLength: source.length,
            });
            return { args: object, repairedTrailingClosers: 1 };
          }
        } catch {
          // Przejdź do ścisłego błędu poniżej
        }
      }
      const position = objectEnd + 1 + extraIndex;
      const ch = source[position];
      const span = `(JSON ended at ${objectEnd + 1}, total length ${source.length})`;
      const detail = ch === '{' || ch === '['
        ? `Multiple top-level JSON values are not allowed (extra value at position ${position}).`
        : ch === '}' || ch === ']'
          ? `Unexpected closing bracket "${ch}" after JSON at position ${position} ${span}.`
          : ch === '<'
            ? `Unexpected tag marker after JSON at position ${position} ${span}.`
            : `Unexpected non-whitespace character after JSON at position ${position} ${span}.`;
      return fail(detail, position);
    }
    try {
      const parsed: unknown = JSON.parse(source);
      const object = asPlainObject(parsed);
      return object ? { args: object } : fail(`${toolName} requires a JSON object, not another JSON value.`, 0, 'not_object');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid JSON.';
      return fail(message.slice(0, 220), extractJsonErrorPosition(message));
    }
  }

  /**
   * Repairs only recognizable invalid JSON escapes using a proper state machine
   * (tracks `inString` AND `escaped` so `\\"` never flips string polarity and
   * valid `\\` pairs are NEVER double-escaped or truncated).
   */
  function repairKnownEscapes(source: string): string {
    let out = '';
    let inString = false;
    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (!inString) {
        if (ch === '"') inString = true;
        out += ch;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        continue;
      }
      if (ch === '\\') {
        const next = source[i + 1] ?? '';
        // Keep valid JSON two-char escape sequences intact and advance past BOTH chars
        if ('"\\/bfnrt'.includes(next)) {
          out += ch + next;
          i += 1;
          continue;
        }
        // Keep valid \uXXXX unicode escapes intact
        if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(source.slice(i + 2, i + 6))) {
          out += source.slice(i, i + 6);
          i += 5;
          continue;
        }
        // Unescape URL scheme `\:` -> `:`
        if (next === ':') {
          out += ':';
          i += 1;
          continue;
        }
        // Lone invalid backslash (e.g. unescaped Windows path `C:\Program Files`)
        out += '\\\\';
        continue;
      }
      out += ch;
    }
    return out;
  }

  /**
   * Safely parses a Computer Use tool `args` JSON string:
   * 1. Direct JSON.parse (zero mutation of Polish text, Unicode, emoji, or quotes)
   * 2. Conservative repair (wrapper strip, fences, brace trim, typographic quotes,
   *    raw control chars, trailing commas, state-machine escape repair) + second JSON.parse
   * 3. Structured diagnostics (stage, position, masked context) on failure.
   */
  export function safeParseToolArgs(raw: string, options?: { strictObject?: boolean; toolName?: string }): ToolArgsParseResult {
    if (options?.strictObject) return strictJsonObject(raw, options.toolName);
    try {
      const parsedDirect: unknown = JSON.parse(raw);
      if (typeof parsedDirect === 'string') {
        return {
          args: null,
          errorStage: 'double_serialized',
          errorDetail: 'Double-serialized JSON string detected; expected a JSON object, not a quoted JSON string.',
          safeContext: buildSafeContext(raw, 0),
          rawPreviewStart: raw.slice(0, 200),
          rawPreviewEnd: raw.slice(-200),
        };
      }
      const direct = asPlainObject(parsedDirect);
      if (direct) return { args: direct };
      return {
        args: null,
        errorStage: 'not_object',
        errorDetail: 'Parsed JSON value is not a plain object.',
        safeContext: buildSafeContext(raw, 0),
        rawPreviewStart: raw.slice(0, 200),
        rawPreviewEnd: raw.slice(-200),
      };
    } catch (err) {
      const firstError = err instanceof Error ? err.message : String(err);
      const cleaned = repairKnownEscapes(cleanJsonCandidate(raw));
      try {
        const parsedRepaired: unknown = JSON.parse(cleaned);
        if (typeof parsedRepaired === 'string') {
          return {
            args: null,
            errorStage: 'double_serialized',
            errorDetail: 'Double-serialized JSON string detected after cleanup; expected a JSON object.',
            safeContext: buildSafeContext(cleaned, 0),
            rawPreviewStart: raw.slice(0, 200),
            rawPreviewEnd: raw.slice(-200),
          };
        }
        const repaired = asPlainObject(parsedRepaired);
        if (repaired) return { args: repaired };
        return {
          args: null,
          errorStage: 'not_object',
          errorDetail: 'Repaired JSON value is not a plain object.',
          safeContext: buildSafeContext(cleaned, 0),
          rawPreviewStart: raw.slice(0, 200),
          rawPreviewEnd: raw.slice(-200),
        };
      } catch (repairErr) {
        const repairMsg = repairErr instanceof Error ? repairErr.message : String(repairErr);
        const pos = extractJsonErrorPosition(repairMsg) ?? extractJsonErrorPosition(firstError);
        return {
          args: null,
          errorStage: 'after_cleanup',
          errorPosition: pos,
          safeContext: buildSafeContext(cleaned, pos),
          errorDetail: `${firstError} (after cleanup: ${repairMsg})`.slice(0, 260),
          rawPreviewStart: raw.slice(0, 200),
          rawPreviewEnd: raw.slice(-200),
        };
      }
    }
  }

  export function normalizeSchemaEnumCase(args: Record<string, unknown>, schema: Record<string, unknown>, key: string): Record<string, unknown> {
    const properties = schema.properties && typeof schema.properties === 'object' ? schema.properties as Record<string, unknown> : {};
    const field = properties[key] && typeof properties[key] === 'object' ? properties[key] as Record<string, unknown> : {};
    const values = Array.isArray(field.enum) ? field.enum.filter((v): v is string => typeof v === 'string') : [];
    const value = args[key];
    if (typeof value !== 'string' || !values.length) return args;
    const canonical = values.find((v) => v.toLowerCase() === value.toLowerCase());
    return canonical ? { ...args, [key]: canonical } : args;
  }
