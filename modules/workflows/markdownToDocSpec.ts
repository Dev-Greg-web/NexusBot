export interface ParsedDocSection {
  type: 'heading' | 'paragraph' | 'bullets' | 'table';
  text?: string;
  items?: string[];
  rows?: string[][];
}

export interface DirectDocumentSpec {
  title: string;
  summary: string;
  headings: string[];
  paragraphs: string[];
  bullets: string[];
  sections: ParsedDocSection[];
}

function isTableDivider(line: string): boolean {
  return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(line.trim());
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function stripBraceJsonMatching(text: string, keyRe: RegExp): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '{') {
      let depth = 0;
      let inStr = false;
      let esc = false;
      let end = -1;
      for (let j = i; j < text.length; j += 1) {
        const ch = text[j];
        if (esc) { esc = false; continue; }
        if (ch === '\\' && inStr) { esc = true; continue; }
        if (ch === '"') { inStr = !inStr; continue; }
        if (inStr) continue;
        if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) { end = j; break; }
        }
      }
      if (end > i) {
        const slice = text.slice(i, end + 1);
        if (keyRe.test(slice)) {
          i = end + 1;
          continue;
        }
      }
    }
    out += text[i];
    i += 1;
  }
  return out;
}

/**
 * Removes raw LLM tool-call JSON payloads (`{"tool": ...}`, `<tool_call>...</tool_call>`,
 * `memoryMode`, `toolsUsed`) so they never leak onto page 1 of a generated PDF/DOCX.
 */
export function stripToolCallJson(text: string): string {
  const TOOL_JSON_RE = /"(?:tool|tool_name|toolName)"\s*:\s*"[^"]+"[\s\S]*?"(?:arguments|args|parameters|input)"\s*:/i;
  const META_JSON_RE = /"(?:memoryMode|toolsUsed|agentId)"\s*:/i;
  let cleaned = text
    .replace(/<tool_call\b[^>]*>[\s\S]*?<\/tool_call>/gi, '')
    .replace(/```(?:json)?\s*([\s\S]*?)```/gi, (full, body: string) =>
      TOOL_JSON_RE.test(body) || META_JSON_RE.test(body) ? '' : full,
    );
  cleaned = stripBraceJsonMatching(cleaned, TOOL_JSON_RE);
  cleaned = stripBraceJsonMatching(cleaned, META_JSON_RE);
  return cleaned.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Deterministic zero-LLM Markdown parser that converts headings, paragraphs,
 * bullet lists, and pipe tables into a structured document spec for doc_create.
 */
export function markdownToDocSpec(markdown: string, fallbackTitle = 'Raport'): DirectDocumentSpec {
  const lines = stripToolCallJson(markdown).replace(/\r\n/g, '\n').split('\n');
  let title = fallbackTitle.trim() || 'Raport';
  const headings: string[] = [];
  const paragraphs: string[] = [];
  const bullets: string[] = [];
  const sections: ParsedDocSection[] = [];

  let i = 0;
  let paragraphBuf: string[] = [];
  let bulletBuf: string[] = [];

  const flushParagraph = () => {
    if (paragraphBuf.length === 0) return;
    const text = paragraphBuf.join(' ').replace(/\s+/g, ' ').trim();
    paragraphBuf = [];
    if (!text) return;
    paragraphs.push(text);
    sections.push({ type: 'paragraph', text });
  };

  const flushBullets = () => {
    if (bulletBuf.length === 0) return;
    const items = [...bulletBuf];
    bulletBuf = [];
    bullets.push(...items);
    sections.push({ type: 'bullets', items });
  };

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();

    if (!line) {
      flushParagraph();
      flushBullets();
      i += 1;
      continue;
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      flushBullets();
      const level = headingMatch[1].length;
      const text = headingMatch[2].trim();
      if (level === 1 && title === (fallbackTitle.trim() || 'Raport')) {
        title = text;
      } else {
        headings.push(text);
        sections.push({ type: 'heading', text });
      }
      i += 1;
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
      flushParagraph();
      flushBullets();
      const rows: string[][] = [splitTableRow(line)];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      sections.push({ type: 'table', rows });
      continue;
    }

    const bulletMatch = line.match(/^(?:[-*+•]|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      flushParagraph();
      bulletBuf.push(bulletMatch[1].trim());
      i += 1;
      continue;
    }

    flushBullets();
    paragraphBuf.push(line);
    i += 1;
  }

  flushParagraph();
  flushBullets();

  const summary = (paragraphs[0] ?? headings[0] ?? title).slice(0, 220);
  return { title, summary, headings, paragraphs, bullets, sections };
}
