import React, { useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import {
  extractSchemaTree,
  resolvePreviewTemplate,
  type PreviewExpressionContext,
  type SchemaTreeItem,
} from './expressionPreview.ts';

export interface ExpressionInputProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  multiline?: boolean;
  rows?: number;
  exprCtx: PreviewExpressionContext;
  className?: string;
}

export const ExpressionInput: React.FC<ExpressionInputProps> = ({
  value,
  onChange,
  placeholder,
  multiline = false,
  rows = 2,
  exprCtx,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  const hasExpr = value.includes('{{') && value.includes('}}');
  const resolved = hasExpr ? resolvePreviewTemplate(value, exprCtx) : '';
  const previewVisible = hasExpr && (focused || showPreview);

  const insertToken = (token: string) => {
    const el = inputRef.current;
    if (el && typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${value.slice(0, start)}${token}${value.slice(end)}`;
      onChange(next);
      setTimeout(() => {
        el.focus();
        el.setSelectionRange(start + token.length, start + token.length);
      }, 0);
    } else {
      onChange(value ? `${value} ${token}` : token);
    }
    setOpen(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    const expr = e.dataTransfer.getData('text/nexus-expr') || e.dataTransfer.getData('text/plain');
    if (!expr) return;
    e.preventDefault();
    e.stopPropagation();
    insertToken(expr);
  };

  const treeGroups: Array<{ title: string; items: SchemaTreeItem[] }> = [];
  if (exprCtx.input !== undefined) {
    treeGroups.push({ title: 'Wejście ($json)', items: extractSchemaTree(exprCtx.input, '$json', 3) });
  }
  if (exprCtx.nodes) {
    for (const [id, entry] of Object.entries(exprCtx.nodes)) {
      const data = entry.json ?? entry.output;
      if (data === undefined) continue;
      treeGroups.push({
        title: entry.label ? `${entry.label} (${id})` : id,
        items: extractSchemaTree(data, `nodes.${id}.json`, 3),
      });
    }
  }
  if (exprCtx.variables && Object.keys(exprCtx.variables).length > 0) {
    treeGroups.push({
      title: 'Zmienne',
      items: Object.entries(exprCtx.variables).map(([k, v]) => ({
        key: k,
        type: 'T' as const,
        expr: `{{ ${k} }}`,
        preview: String(v ?? ''),
        depth: 0,
      })),
    });
  }

  const baseCls =
    `w-full rounded-xl border border-transparent bg-white/[0.045] hover:bg-white/[0.07] pl-3 ${hasExpr ? 'pr-14' : 'pr-8'} py-2 text-[11.5px] text-zinc-100 placeholder:text-zinc-500 outline-none transition focus:border-[#3B82F6]/60 focus:bg-white/[0.06] ${className}`;

  return (
    <div
      className="relative flex flex-col gap-1"
      data-no-drag="true"
      onMouseDown={stop}
      onPointerDown={stop}
      onClick={stop}
    >
      <div className="relative">
        {multiline ? (
          <textarea
            ref={(el) => { inputRef.current = el; }}
            rows={rows}
            spellCheck={false}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onDrop={handleDrop}
            placeholder={placeholder}
            className={`${baseCls} resize-none`}
          />
        ) : (
          <input
            ref={(el) => { inputRef.current = el; }}
            type="text"
            spellCheck={false}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onDrop={handleDrop}
            placeholder={placeholder}
            className={baseCls}
          />
        )}
        <div className="absolute right-1.5 top-1.5 flex items-center gap-0.5">
          {hasExpr && (
            <button
              type="button"
              title={showPreview ? 'Ukryj podgląd wyniku' : 'Podgląd wyniku'}
              onClick={(e) => { e.stopPropagation(); setShowPreview((v) => !v); }}
              className={`rounded-md p-0.5 transition cursor-pointer ${
                showPreview ? 'bg-emerald-500/25 text-emerald-300' : 'bg-white/5 text-zinc-400 hover:bg-white/15 hover:text-zinc-100'
              }`}
            >
              <Eye className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            title="Wstaw zmienną {{ }}"
            onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
            className={`rounded-md px-1 py-0.5 font-mono text-[10px] font-semibold transition cursor-pointer ${
              open ? 'bg-emerald-500/25 text-emerald-300' : 'bg-white/5 text-zinc-400 hover:bg-white/15 hover:text-zinc-100'
            }`}
          >
            {'{ }'}
          </button>
        </div>
      </div>

      {previewVisible && (
        <div className="rounded-lg border border-emerald-500/20 bg-emerald-950/35 px-2 py-1 font-mono text-[10px] text-emerald-300">
          <span className="mr-1.5 text-[9px] uppercase tracking-wider text-emerald-400/70">Result</span>
          <span className="break-all">{resolved || '(puste)'}</span>
        </div>
      )}

      {open && (
        <div
          onWheel={stop}
          className="absolute right-0 top-full z-50 mt-1 max-h-56 w-64 overflow-auto rounded-xl border border-white/15 bg-zinc-950 p-2 text-[10.5px] shadow-2xl"
        >
          {treeGroups.length === 0 ? (
            <p className="py-1 text-zinc-500">Brak danych z poprzednich nodów. Uruchom poprzedni krok.</p>
          ) : (
            treeGroups.map((grp) => (
              <div key={grp.title} className="mb-2 last:mb-0">
                <p className="mb-1 text-[9.5px] font-semibold uppercase tracking-wider text-zinc-500">{grp.title}</p>
                {grp.items.map((it) => (
                  <button
                    key={it.expr}
                    type="button"
                    onClick={() => insertToken(it.expr)}
                    style={{ paddingLeft: `${it.depth * 10 + 6}px` }}
                    className="flex w-full items-center gap-1.5 rounded-md py-1 pr-1.5 text-left hover:bg-emerald-500/15 cursor-pointer"
                  >
                    <span className="w-4 shrink-0 text-center font-mono text-[9.5px] text-emerald-400">{it.type}</span>
                    <span className="truncate font-mono text-zinc-200">{it.key}</span>
                    <span className="ml-auto truncate text-[9.5px] text-zinc-500">{it.preview}</span>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
