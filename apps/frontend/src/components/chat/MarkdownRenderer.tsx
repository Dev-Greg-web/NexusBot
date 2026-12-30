import { Fragment, useMemo, type ReactNode } from 'react';
import { parseMarkdownBlocks } from '../../utils/markdownParser';
import { CodeBlock } from './CodeBlock';

interface MarkdownRendererProps {
  content: string;
}

const SAFE_URL_RE = /^(https?:|mailto:|#)/i;

function isSafeUrl(raw: string): boolean {
  const trimmed = raw.trim();
  return SAFE_URL_RE.test(trimmed);
}

// Inline tokenizer producing pure React nodes (zero dangerouslySetInnerHTML → XSS-safe).
// Links [label](url) are parsed iteratively with balanced parenthesis counting to prevent ReDoS.
const INLINE_RE =
  /(`[^`\n]+`|\$[^$\n]+\$|\*\*\*[^*\n]+\*\*\*|\*\*[^*\n]+\*\*|(?<![A-Za-z0-9_])__[^_\n]+__(?![A-Za-z0-9_])|~~[^~\n]+~~|\*[^*\n]+\*|(?<![A-Za-z0-9_])_(?!\s)[^_\n]+(?<!\s)_(?![A-Za-z0-9_])|https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

function formatSimpleLatex(raw: string): string {
  return raw.replace(/\\dots|\\cdots|\\ldots/g, '…').replace(/\\cdot|\\times/g, '·').replace(/\\le\b/g, '≤').replace(/\\ge\b/g, '≥').replace(/\\neq\b/g, '≠').replace(/\^2\b/g, '²').replace(/\^3\b/g, '³').replace(/\^n\b/g, 'ⁿ').replace(/\\sum\b/g, 'Σ').trim();
}

const MAX_INLINE_DEPTH = 8;

function parseLinkAt(text: string, start: number): { label: string; href: string; end: number } | null {
  if (text[start] !== '[') return null;
  const closeBracket = text.indexOf(']', start + 1);
  if (closeBracket <= start + 1) return null;
  if (text[closeBracket + 1] !== '(') return null;
  const urlStart = closeBracket + 2;
  let depth = 1;
  let i = urlStart;
  while (i < text.length && depth > 0) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') return null;
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (depth === 0) break;
    i += 1;
  }
  if (depth !== 0 || i <= urlStart) return null;
  return {
    label: text.slice(start + 1, closeBracket),
    href: text.slice(urlStart, i),
    end: i + 1,
  };
}

function renderInlineFormatting(text: string, keyPrefix: string, depth: number): ReactNode[] {
  const inlineRe = new RegExp(INLINE_RE.source, 'g');
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let occ = 0;
  let count = 0;
  let match: RegExpExecArray | null;

  while ((match = inlineRe.exec(text)) !== null && count < 2000) {
    count += 1;
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${occ++}-${match.index}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="rounded-md border border-[var(--nx-border)] bg-[var(--nx-surface-active)] px-1.5 py-[1px] font-mono text-[12.5px] text-[var(--nx-text)]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('$') && token.endsWith('$') && token.length > 2) {
      nodes.push(
        <span key={key} className="font-mono text-[12.5px] text-zinc-200">
          {formatSimpleLatex(token.slice(1, -1))}
        </span>,
      );
    } else if (/^https?:\/\//i.test(token)) {
      nodes.push(
        <a
          key={key}
          href={token}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sky-400 underline decoration-sky-400/40 underline-offset-2 transition-colors hover:text-sky-300"
        >
          {token}
        </a>,
      );
    } else if (token.startsWith('***') && token.endsWith('***')) {
      nodes.push(
        <strong key={key} className="font-semibold italic text-[var(--nx-text)]">
          {renderInline(token.slice(3, -3), `${key}-bi`, depth + 1)}
        </strong>,
      );
    } else if (
      (token.startsWith('**') && token.endsWith('**')) ||
      (token.startsWith('__') && token.endsWith('__'))
    ) {
      nodes.push(
        <strong key={key} className="font-semibold text-[var(--nx-text)]">
          {renderInline(token.slice(2, -2), `${key}-b`, depth + 1)}
        </strong>,
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      nodes.push(
        <del key={key} className="text-[var(--nx-text-muted)] line-through">
          {renderInline(token.slice(2, -2), `${key}-del`, depth + 1)}
        </del>,
      );
    } else if (
      (token.startsWith('*') && token.endsWith('*')) ||
      (token.startsWith('_') && token.endsWith('_'))
    ) {
      nodes.push(
        <em key={key} className="italic">
          {renderInline(token.slice(1, -1), `${key}-i`, depth + 1)}
        </em>,
      );
    }

    lastIndex = inlineRe.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function renderInline(text: string, keyPrefix: string, depth = 0): ReactNode[] {
  if (depth > MAX_INLINE_DEPTH) return [text];
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let linkOcc = 0;

  while (cursor < text.length) {
    const openIdx = text.indexOf('[', cursor);
    if (openIdx === -1) {
      nodes.push(...renderInlineFormatting(text.slice(cursor), `${keyPrefix}-t-${cursor}`, depth));
      break;
    }
    const parsed = parseLinkAt(text, openIdx);
    if (!parsed) {
      nodes.push(...renderInlineFormatting(text.slice(cursor, openIdx + 1), `${keyPrefix}-t-${cursor}`, depth));
      cursor = openIdx + 1;
      continue;
    }
    if (openIdx > cursor) {
      nodes.push(...renderInlineFormatting(text.slice(cursor, openIdx), `${keyPrefix}-t-${cursor}`, depth));
    }
    const href = parsed.href.trim();
    const key = `${keyPrefix}-l-${linkOcc++}-${openIdx}`;
    if (isSafeUrl(href)) {
      const isHash = href.startsWith('#');
      nodes.push(
        <a
          key={key}
          href={href}
          {...(isHash ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
          className="text-sky-400 underline decoration-sky-400/40 underline-offset-2 transition-colors hover:text-sky-300"
        >
          {renderInline(parsed.label, `${key}-a`, depth + 1)}
        </a>,
      );
    } else {
      nodes.push(text.slice(openIdx, parsed.end));
    }
    cursor = parsed.end;
  }

  return nodes;
}

function renderMultilineInline(text: string, keyPrefix: string): ReactNode {
  const lines = text.split('\n');
  return lines.map((line, idx) => (
    <Fragment key={`${keyPrefix}-l-${idx}`}>
      {idx > 0 && <br />}
      {renderInline(line, `${keyPrefix}-l-${idx}`)}
    </Fragment>
  ));
}

const MAX_MARKDOWN_LENGTH = 20_000;

export function MarkdownRenderer({ content }: MarkdownRendererProps) {
  const isTooLong = content.length > MAX_MARKDOWN_LENGTH;
  const blocks = useMemo(
    () => (isTooLong ? [] : parseMarkdownBlocks(content)),
    [content, isTooLong],
  );

  if (isTooLong) {
    return (
      <div className="space-y-2 text-[13.5px]">
        <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[12px] text-amber-400">
          Odpowiedź została skrócona (przekroczono bezpieczny limit długości).
        </p>
        <pre className="whitespace-pre-wrap break-words font-mono text-[12.5px] leading-relaxed text-[var(--nx-text)]">
          {content.slice(0, MAX_MARKDOWN_LENGTH)}
        </pre>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 text-[14px] leading-[1.65] text-[var(--nx-text)] break-words">
      {blocks.map((block, idx) => {
        const key = `b-${idx}`;
        if (block.type === 'code') {
          return <CodeBlock key={key} code={block.code} language={block.language} />;
        }
        if (block.type === 'heading') {
          const cls =
            block.level === 1
              ? 'mt-3 mb-1 text-[18px] font-semibold tracking-tight text-[var(--nx-text)]'
              : block.level === 2
                ? 'mt-2.5 mb-1 text-[16px] font-semibold tracking-tight text-[var(--nx-text)]'
                : block.level === 3
                  ? 'mt-2 mb-0.5 text-[14.5px] font-semibold text-[var(--nx-text)]'
                  : 'mt-1.5 mb-0.5 text-[13.5px] font-semibold text-[var(--nx-text-secondary)]';
          const Tag = `h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4';
          return (
            <Tag key={key} className={cls}>
              {renderInline(block.text, key)}
            </Tag>
          );
        }
        if (block.type === 'hr') {
          return <hr key={key} className="my-3 border-t border-[var(--nx-border)]" />;
        }
        if (block.type === 'blockquote') {
          return (
            <blockquote
              key={key}
              className="border-l-2 border-[var(--nx-border-strong)] bg-[var(--nx-surface-hover)] px-3.5 py-2 text-[13.5px] text-[var(--nx-text-secondary)] rounded-r-lg"
            >
              {renderMultilineInline(block.lines.join('\n'), key)}
            </blockquote>
          );
        }
        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul';
          return (
            <ListTag
              key={key}
              className={`space-y-1 pl-5 ${block.ordered ? 'list-decimal' : 'list-disc'} marker:text-[var(--nx-text-muted)]`}
            >
              {block.items.map((item, itemIdx) => (
                <li key={`${key}-i-${itemIdx}`} className="pl-0.5">
                  {renderInline(item, `${key}-i-${itemIdx}`)}
                </li>
              ))}
            </ListTag>
          );
        }
        if (block.type === 'table') {
          return (
            <div key={key} className="nx-scroll my-2 overflow-x-auto rounded-lg border border-[var(--nx-border)]">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead className="bg-[var(--nx-surface-hover)] text-[var(--nx-text-secondary)]">
                  <tr>
                    {block.headers.map((h, hIdx) => (
                      <th key={hIdx} className="border-b border-[var(--nx-border)] px-3 py-2 font-medium">
                        {renderInline(h, `${key}-h-${hIdx}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="border-b border-[var(--nx-border)] last:border-b-0">
                      {block.headers.map((_, cIdx) => (
                        <td key={cIdx} className="px-3 py-2 align-top text-[var(--nx-text)]">
                          {renderInline(row[cIdx] ?? '', `${key}-r-${rIdx}-${cIdx}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return (
          <p key={key} className="leading-[1.65]">
            {renderMultilineInline(block.text, key)}
          </p>
        );
      })}
    </div>
  );
}
