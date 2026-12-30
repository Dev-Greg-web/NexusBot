export interface ParsedDelegateTag {
  targetBotId: string;
  task: string;
  dedupeKey: string;
}

function maskFencedCodeBlocks(text: string): string {
  return text.replace(/```[\s\S]*?```/g, (block) => ' '.repeat(block.length));
}

function decodeAttr(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const m of attrText.matchAll(attrRe)) {
    const key = m[1].toLowerCase();
    attrs[key] = decodeAttr(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

function normalizeDedupeKey(targetBotId: string, task: string): string {
  const cleanTarget = targetBotId.trim().toLowerCase();
  const cleanTask = task.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 180);
  return `${cleanTarget}::${cleanTask}`;
}

function findDelegateTagEnd(source: string, start: number): number {
  let quote = '';
  for (let i = start + 1; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') return i;
  }
  return -1;
}

/**
 * Parses `<delegate ... />` and paired `<delegate ...>body</delegate>` tags.
 * Masks fenced code blocks so examples in markdown never trigger delegations.
 */
export function parseDelegateTags(text: string): ParsedDelegateTag[] {
  if (!text || !text.toLowerCase().includes('<delegate')) return [];
  const masked = maskFencedCodeBlocks(text);
  const out: ParsedDelegateTag[] = [];
  const seen = new Set<string>();

  const openRe = /<delegate\b/gi;
  for (let match = openRe.exec(masked); match; match = openRe.exec(masked)) {
    const tagEnd = findDelegateTagEnd(masked, match.index);
    if (tagEnd < 0) break;
    const rawOpen = masked.slice(match.index, tagEnd + 1);
    const selfClosing = /\/\s*>$/.test(rawOpen);
    const attrSlice = rawOpen.replace(/^<delegate\b/i, '').replace(/\/?\s*>$/, '');
    let body = '';
    let nextPos = tagEnd + 1;
    if (!selfClosing) {
      const closeRe = /<\/delegate\s*>/gi;
      closeRe.lastIndex = tagEnd + 1;
      const closeMatch = closeRe.exec(masked);
      if (!closeMatch) {
        openRe.lastIndex = tagEnd + 1;
        continue;
      }
      body = masked.slice(tagEnd + 1, closeMatch.index).trim();
      nextPos = closeMatch.index + closeMatch[0].length;
    }
    openRe.lastIndex = nextPos;
    const attrs = parseAttributes(attrSlice);
    const targetBotId = (attrs.to || attrs.agent || attrs.target || attrs.bot || '').trim();
    const task = (attrs.task || body || '').trim();
    if (!targetBotId || !task) continue;
    const dedupeKey = normalizeDedupeKey(targetBotId, task);
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({ targetBotId, task, dedupeKey });
  }
  return out;
}

/**
 * Removes `<delegate ... />`, `<delegate ...>...</delegate>`, stray `</delegate>`,
 * and truncated trailing `<delegate ...` tags from user-visible text.
 */
export function stripDelegateTags(text: string): string {
  if (!text || !/\/?delegate\b/i.test(text)) return text;
  return text
    .replace(/<delegate\b[^>]*?(?:\/>|>[\s\S]*?<\/delegate>)/gi, '')
    .replace(/<\/delegate\s*>/gi, '')
    .replace(/<delegate\b[^>]*$/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export class DelegateTagStreamFilter {
  private pending = '';
  private hiding = false;

  reset(): void { this.pending = ''; this.hiding = false; }

  push(chunk: string): string {
    let input = this.pending + chunk;
    this.pending = '';
    let visible = '';
    while (input) {
      if (this.hiding) {
        const low = input.toLowerCase();
        const close = low.indexOf('</delegate');
        if (close < 0) {
          const keep = this.suffixLength(low, ['</delegate']);
          this.pending = keep ? input.slice(-keep) : '';
          return visible;
        }
        const closeEnd = input.indexOf('>', close);
        if (closeEnd < 0) { this.pending = input.slice(close); return visible; }
        input = input.slice(closeEnd + 1);
        this.hiding = false;
        continue;
      }

      const low = input.toLowerCase();
      const openPos = low.indexOf('<delegate');
      const strayClosePos = low.indexOf('</delegate');
      const hasOpen = openPos >= 0 && /[\s/>]/.test(low[openPos + 9] ?? '');
      const hasStrayClose = strayClosePos >= 0 && /[\s>]/.test(low[strayClosePos + 10] ?? '');

      if (hasStrayClose && (!hasOpen || strayClosePos < openPos)) {
        visible += input.slice(0, strayClosePos);
        const closeEnd = input.indexOf('>', strayClosePos);
        if (closeEnd < 0) { this.pending = input.slice(strayClosePos); return visible; }
        input = input.slice(closeEnd + 1);
        continue;
      }

      if (hasOpen) {
        visible += input.slice(0, openPos);
        const tagEnd = input.indexOf('>', openPos);
        if (tagEnd < 0) { this.pending = input.slice(openPos); return visible; }
        const tagText = input.slice(openPos, tagEnd + 1);
        input = input.slice(tagEnd + 1);
        if (!/\/\s*>$/.test(tagText)) this.hiding = true;
        continue;
      }

      const keep = this.suffixLength(low, ['<delegate', '</delegate']);
      visible += keep ? input.slice(0, -keep) : input;
      if (keep) this.pending = input.slice(-keep);
      return visible;
    }
    return visible;
  }

  finish(): { text: string; incompleteTag: boolean } {
    const incompleteTag = this.hiding || /<\/?delegate/i.test(this.pending);
    const text = incompleteTag ? '' : this.pending;
    this.pending = '';
    this.hiding = false;
    return { text, incompleteTag };
  }

  private suffixLength(value: string, markers: string[]): number {
    for (let len = Math.min(value.length, Math.max(...markers.map((m) => m.length))); len > 0; len--) {
      if (markers.some((m) => m.startsWith(value.slice(-len)))) return len;
    }
    return 0;
  }
}
