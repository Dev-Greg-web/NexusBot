export const LEAKED_TOOL_NAMES = [
  'computer_tool',
  'computertool',
  'doc_create',
  'doc_read',
  'doc_edit',
  'presentation_create',
  'presentation_inspect',
  'fs_write_file',
  'fs_read_file',
] as const;

const LEAKED_TOOL_PATTERN = LEAKED_TOOL_NAMES.join('|');

const FULL_OR_MALFORMED_TAG_RE = new RegExp(
  `\\\\?<\\s*(${LEAKED_TOOL_PATTERN})\\b[^>]*>[\\s\\S]*?\\\\?<\\/\\s*\\1\\s*>`,
  'gi',
);

const UNCLOSED_TAG_RE = new RegExp(
  `\\\\?<\\s*(?:${LEAKED_TOOL_PATTERN})\\b(?:[^>]*>\\s*(?:\\{[\\s\\S]*)?$)`,
  'gi',
);

const ORPHAN_CLOSE_TAG_RE = new RegExp(
  `\\\\?<\\/\\s*(?:${LEAKED_TOOL_PATTERN})\\s*>`,
  'gi',
);

const LEAKED_THOUGHT_RE = new RegExp(
  `(?:^|\\s)(?:Now\\s+call|We\\s+need\\s+to\\s+(?:output|call|use|invoke)(?:\\s+a)?\\s+tool\\s*call|We\\s+will\\s+call|Let'?s\\s+call|I\\s+(?:will|should|need\\s+to)\\s+call)\\s*(?:${LEAKED_TOOL_PATTERN})?\\b[^\\n<]{0,120}(?:\\.(?=\\s|$|[A-Z<\\\\])|\\n|$)`,
  'gi',
);

const TOOL_NAME_THOUGHT_RE = new RegExp(
  `(?:Now|Next|Then|First)\\s+(?:call|invoke|run|execute)\\s+(?:${LEAKED_TOOL_PATTERN})\\b[.,:;!?]?`,
  'gi',
);

const WE_TOOL_CALL_RE = /\bWe\s+need\s+to\s+output\s+tool\s+call\.?/gi;

const WE_WILL_CALL_RE = new RegExp(
  `\\b(?:We|I)\\s+will\\s+call\\s+(?:${LEAKED_TOOL_PATTERN})\\b[^.\\n]{0,80}\\.?`,
  'gi',
);

function transformOutsideCodeFences(text: string, fn: (segment: string) => string): string {
  const parts = text.split(/(```[\s\S]*?(?:```|$))/g);
  return parts
    .map((part, idx) => (idx % 2 === 1 ? part : fn(part)))
    .join('');
}

export function sanitizeLeakedToolOutput(text: string): string {
  if (!text) return text;
  const cleaned = transformOutsideCodeFences(text, (segment) => {
    let out = segment;
    out = out.replace(FULL_OR_MALFORMED_TAG_RE, '');
    out = out.replace(UNCLOSED_TAG_RE, '');
    out = out.replace(ORPHAN_CLOSE_TAG_RE, '');
    out = out.replace(WE_TOOL_CALL_RE, '');
    out = out.replace(TOOL_NAME_THOUGHT_RE, '');
    out = out.replace(WE_WILL_CALL_RE, '');
    out = out.replace(LEAKED_THOUGHT_RE, (m) => (m.startsWith('\n') ? '\n' : ' '));
    out = out.replace(/[ \t]{2,}/g, ' ');
    out = out.replace(/[ \t]+\n/g, '\n');
    out = out.replace(/\n{3,}/g, '\n\n');
    return out;
  });
  return cleaned.trim();
}
