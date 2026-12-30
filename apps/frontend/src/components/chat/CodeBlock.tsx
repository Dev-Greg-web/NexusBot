import { useMemo, useState } from 'react';
import { Check, Copy, Play } from 'lucide-react';
import { buildCanvasPreviewFromBlock } from '../../utils/canvasExtractor';
import { normalizeLang, TOKEN_CLASSES, tokenizeLine } from '../../utils/syntaxHighlight';

interface CodeBlockProps {
  code: string;
  language?: string;
}

export function CodeBlock({ code, language }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const langLabel = normalizeLang(language) || 'text';
  const lines = useMemo(() => code.replace(/\n$/, '').split('\n'), [code]);
  const previewHtml = useMemo(() => buildCanvasPreviewFromBlock(code, langLabel), [code, langLabel]);

  const handleOpenPreview = () => {
    if (!previewHtml) return;
    window.dispatchEvent(new CustomEvent('nexus:open-canvas', { detail: { code: previewHtml } }));
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-[var(--nx-code-border)] bg-[var(--nx-code-bg)] text-[12.5px]">
      <div className="flex h-8 items-center justify-between border-b border-[var(--nx-code-border)] bg-[var(--nx-code-header)] px-3">
        <span className="font-mono text-[11px] font-medium lowercase tracking-wide text-zinc-400">
          {langLabel}
        </span>
        <div className="flex items-center gap-1">
          {previewHtml && (
            <button
              type="button"
              onClick={handleOpenPreview}
              aria-label="Podgląd na żywo (Canvas)"
              className="inline-flex h-6 items-center gap-1 rounded-md border border-cyan-400/30 bg-cyan-500/15 px-2 text-[11px] font-medium text-cyan-200 transition-colors hover:bg-cyan-500/25 cursor-pointer"
            >
              <Play className="h-3 w-3" aria-hidden="true" />
              <span>Podgląd na żywo (Canvas)</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label="Kopiuj kod"
            className="inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium text-zinc-400 transition-colors hover:bg-white/8 hover:text-zinc-100 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                <span className="text-emerald-400">Skopiowano</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" aria-hidden="true" />
                <span>Kopiuj</span>
              </>
            )}
          </button>
        </div>
      </div>
      <div className="nx-scroll overflow-x-auto px-3.5 py-3">
        <pre className="m-0 font-mono text-[12.5px] leading-[1.6] text-zinc-200">
          <code>
            {lines.map((line, lineIdx) => (
              <div key={lineIdx} className="min-h-[1.2em]">
                {line.length === 0
                  ? '\u00a0'
                  : tokenizeLine(line, langLabel).map((tok, tokIdx) => (
                      <span key={tokIdx} className={TOKEN_CLASSES[tok.kind]}>
                        {tok.value}
                      </span>
                    ))}
              </div>
            ))}
          </code>
        </pre>
      </div>
    </div>
  );
}
