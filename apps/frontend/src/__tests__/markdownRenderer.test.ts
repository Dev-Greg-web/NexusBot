import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MarkdownRenderer } from '../components/chat/MarkdownRenderer';

const render = (md: string) => renderToStaticMarkup(createElement(MarkdownRenderer, { content: md }));

describe('AUDIT-018: MarkdownRenderer snake_case, balanced link parens & XSS safety', () => {
  it('does not italicize or bold snake_case identifiers', () => {
    const html = render('Use foo_bar_baz and my__var__name here.');
    expect(html).toContain('foo_bar_baz');
    expect(html).toContain('my__var__name');
    expect(html).not.toContain('<em>bar</em>');
    expect(html).not.toContain('<strong>var</strong>');
  });

  it('still renders standalone _italic_ and __bold__', () => {
    const html = render('This is _italic_ and __bold__ text.');
    expect(html).toContain('<em');
    expect(html).toContain('italic');
    expect(html).toContain('<strong');
    expect(html).toContain('bold');
  });

  it('preserves balanced parentheses in Markdown links', () => {
    const url = 'https://en.wikipedia.org/wiki/Rust_(programming_language)';
    const html = render(`[Rust](${url})`);
    expect(html).toContain(`href="${url}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('blocks unsafe URL schemes and omits target=_blank for hash anchors', () => {
    const bad = render('[click](javascript:alert(1)) [data](data:text/html,x)');
    expect(bad).not.toContain('<a ');
    const anchor = render('[jump](#section-1)');
    expect(anchor).toContain('href="#section-1"');
    expect(anchor).not.toContain('target="_blank"');
  });
});
