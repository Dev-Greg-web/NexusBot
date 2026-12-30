const DSML_TAG_RE = /<\/?\s*[|｜]DSML[|｜]\s*(?:function_calls|invoke|parameter)\b[^>]*>/i;
const DSML_BLOCK_RE = /<\s*[|｜]DSML[|｜]\s*function_calls\b[\s\S]*?(?:<\/\s*[|｜]DSML[|｜]\s*function_calls\s*>|$)/gi;
const DSML_STANDALONE_TAG_RE = /<\/?\s*[|｜]DSML[|｜]\s*(?:function_calls|invoke|parameter)\b[^>]*>/gi;
const DSML_PLACEHOLDER = '[Removed invalid native DSML tool call syntax; no tool was executed.]';

export interface DsmlDetectionResult {
  detected: boolean;
  position?: number;
  safeContext?: string;
}

/**
 * Detects actual DSML tool-call wrapper tags (`<|DSML|...>` or `<｜DSML｜...>`)
 * in text that has already been stripped of fenced/inline code blocks.
 */
export function detectDsmlWrapper(maskedText: string): DsmlDetectionResult {
  if (!maskedText) return { detected: false };
  const match = DSML_TAG_RE.exec(maskedText);
  if (!match) return { detected: false };
  const start = Math.max(0, match.index - 20);
  const end = Math.min(maskedText.length, match.index + 60);
  const safeContext = maskedText.slice(start, end).replace(/\s+/g, ' ').trim();
  return {
    detected: true,
    position: match.index,
    safeContext,
  };
}

/**
 * Replaces raw DSML blocks and standalone DSML tags with a neutral placeholder
 * while preserving non-DSML assistant prose for repair context.
 */
export function sanitizeDsmlForRepairHistory(rawOutput: string): string {
  const sanitized = rawOutput
    .replace(DSML_BLOCK_RE, DSML_PLACEHOLDER)
    .replace(DSML_STANDALONE_TAG_RE, DSML_PLACEHOLDER)
    .trim();
  return sanitized || DSML_PLACEHOLDER;
}
