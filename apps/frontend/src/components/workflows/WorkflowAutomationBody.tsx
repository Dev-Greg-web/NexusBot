import React, { useState } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { ExpressionInput } from './ExpressionInput.tsx';
import { NodeSelect } from './NodeSelect.tsx';
import type { PreviewExpressionContext } from './expressionPreview.ts';
import type { CanvasNode } from './workflowTypes.ts';

interface WorkflowAutomationBodyProps {
  node: CanvasNode;
  onChange: (patch: Partial<CanvasNode>) => void;
  exprCtx: PreviewExpressionContext;
}

const inpCls = 'w-full rounded-xl bg-white/[0.045] hover:bg-white/[0.07] px-3 py-2 text-[11.5px] text-zinc-100 placeholder:text-zinc-500 outline-none focus:ring-1 focus:ring-[#3B82F6]/60';
const lblCls = 'flex flex-col gap-1 text-[10.5px] font-medium text-zinc-400';

export const isAutomationKind = (kind: string): boolean =>
  kind === 'http_request' || kind === 'switch_router' || kind === 'loop_iterator' ||
  kind === 'merge_aggregator' || kind === 'delay_wait' || kind === 'transform_set' || kind === 'filter_gate';

const METHOD_BADGE: Record<string, string> = {
  GET: 'bg-sky-500/20 text-sky-300 border-sky-400/30',
  POST: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30',
  PUT: 'bg-amber-500/20 text-amber-300 border-amber-400/30',
  PATCH: 'bg-amber-500/20 text-amber-300 border-amber-400/30',
  DELETE: 'bg-rose-500/20 text-rose-300 border-rose-400/30',
};

export const WorkflowAutomationBody: React.FC<WorkflowAutomationBodyProps> = ({ node, onChange, exprCtx }) => {
  const [showHeaders, setShowHeaders] = useState(false);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  switch (node.kind) {
    case 'http_request': {
      const method = node.httpMethod ?? 'GET';
      const hasBody = method === 'POST' || method === 'PUT' || method === 'PATCH';
      return (
        <div className="flex flex-col gap-2" onPointerDown={stop} onClick={stop}>
          <div className="flex items-center gap-2">
            <span className={`shrink-0 rounded-lg border px-2 py-1 font-mono text-[10.5px] font-bold ${METHOD_BADGE[method] ?? METHOD_BADGE.GET}`}>
              {method}
            </span>
            <NodeSelect
              compact
              className="min-w-0 flex-1"
              value={method}
              onChange={(v) => onChange({ httpMethod: v as CanvasNode['httpMethod'] })}
              options={[
                { value: 'GET', label: 'Pobierz stronę / dane' },
                { value: 'POST', label: 'Wyślij dane' },
                { value: 'PUT', label: 'Zaktualizuj dane' },
                { value: 'PATCH', label: 'Zmień część danych' },
                { value: 'DELETE', label: 'Usuń dane' },
              ]}
            />
          </div>
          <ExpressionInput value={node.httpUrl ?? ''} onChange={(v) => onChange({ httpUrl: v })} placeholder="https://..." exprCtx={exprCtx} />
          {hasBody && (
            <ExpressionInput value={node.httpBodyJson ?? ''} onChange={(v) => onChange({ httpBodyJson: v })} placeholder="Co wysłać? (tekst lub dane z kroku)" multiline rows={2} exprCtx={exprCtx} />
          )}
          <div className="border-t border-white/[0.06] pt-1.5">
            <button type="button" onClick={() => setShowHeaders((v) => !v)} className="text-left text-[10.5px] font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer">
              {showHeaders ? 'Ukryj opcje zaawansowane ▴' : 'Opcje zaawansowane ▾'}
            </button>
            {showHeaders && (
              <div className="mt-1.5">
                <ExpressionInput value={node.httpHeadersJson ?? ''} onChange={(v) => onChange({ httpHeadersJson: v })} placeholder='Nagłówki / klucz API (JSON)' exprCtx={exprCtx} />
              </div>
            )}
          </div>
        </div>
      );
    }

    case 'switch_router': {
      const rules = node.switchRules ?? [];
      const updateRule = (idx: number, patch: Partial<(typeof rules)[number]>) =>
        onChange({ switchRules: rules.map((r, i) => (i === idx ? { ...r, ...patch } : r)) });
      return (
        <div className="flex flex-col gap-1.5" onPointerDown={stop} onClick={stop}>
          {rules.length === 0 && (
            <p className="rounded-xl bg-white/[0.03] px-2.5 py-2 text-[10.5px] text-zinc-400">
              Kieruje przepływ na różne ścieżki zależnie od wyniku.
            </p>
          )}
          {rules.map((r, idx) => (
            <div key={r.id || idx} className="flex items-center gap-1 rounded-xl bg-white/[0.03] p-1">
              <input spellCheck={false} value={r.label} onChange={(e) => updateRule(idx, { label: e.target.value })} placeholder="Nazwa" className="w-16 rounded-lg bg-white/[0.05] px-1.5 py-1 text-[10.5px] outline-none" />
              <NodeSelect
                compact
                className="w-24 shrink-0"
                value={r.operator}
                onChange={(v) => updateRule(idx, { operator: v as (typeof r)['operator'] })}
                options={[
                  { value: 'contains', label: 'zawiera' },
                  { value: 'equals', label: 'równe' },
                  { value: 'gt', label: 'większe niż' },
                  { value: 'lt', label: 'mniejsze niż' },
                  { value: 'regex', label: 'wzorzec' },
                ]}
              />
              <input spellCheck={false} value={r.value} onChange={(e) => updateRule(idx, { value: e.target.value })} placeholder="wartość" className="min-w-0 flex-1 rounded-lg bg-white/[0.05] px-1.5 py-1 text-[10.5px] outline-none" />
              <button type="button" onClick={() => onChange({ switchRules: rules.filter((_, i) => i !== idx) })} className="p-1 text-zinc-500 hover:text-rose-400 cursor-pointer">
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => onChange({ switchRules: [...rules, { id: `r${Date.now().toString(36)}`, label: `Ścieżka ${rules.length + 1}`, operator: 'contains', value: '' }] })}
            className="inline-flex items-center justify-center gap-1 rounded-xl border border-dashed border-white/15 py-1.5 text-[11px] text-zinc-300 hover:bg-white/5 cursor-pointer"
          >
            <Plus className="h-3 w-3" /> Dodaj regułę
          </button>
        </div>
      );
    }

    case 'loop_iterator':
      return (
        <div className="grid grid-cols-2 gap-2" onPointerDown={stop} onClick={stop}>
          <label className={lblCls}>
            <span>Podziel tekst po</span>
            <NodeSelect
              compact
              value={node.loopSeparator ?? '\\n'}
              onChange={(v) => onChange({ loopSeparator: v })}
              options={[
                { value: '\\n', label: 'Nowa linia' },
                { value: ',', label: 'Przecinek' },
                { value: ';', label: 'Średnik' },
              ]}
            />
          </label>
          <label className={lblCls}>
            <span>Maks. elementów</span>
            <input type="number" min={1} max={200} value={node.loopMaxIterations ?? 25} onChange={(e) => onChange({ loopMaxIterations: Number(e.target.value) })} className={inpCls} />
          </label>
        </div>
      );

    case 'merge_aggregator':
      return (
        <div className="flex flex-col gap-2" onPointerDown={stop} onClick={stop}>
          <NodeSelect
            value={node.mergeMode ?? 'concat_text'}
            onChange={(v) => onChange({ mergeMode: v as CanvasNode['mergeMode'] })}
            options={[
              { value: 'concat_text', label: 'Połącz tekst' },
              { value: 'json_array', label: 'Lista wyników' },
              { value: 'markdown_sections', label: 'Sekcje tekstu' },
            ]}
          />
          {(node.mergeMode ?? 'concat_text') === 'concat_text' && (
            <input spellCheck={false} value={node.mergeSeparator ?? '\\n\\n'} onChange={(e) => onChange({ mergeSeparator: e.target.value })} placeholder="Separator między wynikami" className={inpCls} />
          )}
        </div>
      );

    case 'delay_wait': {
      const dur = node.waitDuration ?? 5;
      const unit = node.waitUnit ?? 'seconds';
      return (
        <div className="flex flex-col gap-2" onPointerDown={stop} onClick={stop}>
          <div className="flex items-center justify-between rounded-xl bg-white/[0.04] px-3 py-2.5">
            <button type="button" onClick={() => onChange({ waitDuration: Math.max(0, dur - 1) })} className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.06] text-zinc-200 hover:bg-white/[0.12] cursor-pointer">
              <Minus className="h-3.5 w-3.5" />
            </button>
            <div className="text-center">
              <span className="font-mono text-xl font-bold text-zinc-100">{dur}</span>
              <span className="ml-1.5 text-xs text-zinc-400">{unit === 'minutes' ? 'min.' : 'sek.'}</span>
            </div>
            <button type="button" onClick={() => onChange({ waitDuration: dur + 1 })} className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/[0.06] text-zinc-200 hover:bg-white/[0.12] cursor-pointer">
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/[0.03] p-1">
            {([['seconds', 'sek'], ['minutes', 'min']] as const).map(([u, lbl]) => (
              <button key={u} type="button" onClick={() => onChange({ waitUnit: u })} className={`rounded-lg py-1 text-[11px] font-medium transition cursor-pointer ${unit === u ? 'bg-white/15 text-white' : 'text-zinc-400 hover:text-zinc-200'}`}>
                {lbl}
              </button>
            ))}
          </div>
        </div>
      );
    }

    case 'transform_set': {
      const mode = node.transformMode ?? 'template';
      return (
        <div className="flex flex-col gap-2" onPointerDown={stop} onClick={stop}>
          <NodeSelect
            value={mode}
            onChange={(v) => onChange({ transformMode: v as CanvasNode['transformMode'] })}
            options={[
              { value: 'template', label: 'Połącz tekst' },
              { value: 'json_path', label: 'Wyciągnij jedno pole' },
              { value: 'regex_replace', label: 'Zamień słowo' },
            ]}
          />
          {mode === 'template' && (
            <ExpressionInput value={node.transformExpr ?? node.prompt ?? '{{ $json }}'} onChange={(v) => onChange({ transformExpr: v, prompt: v })} placeholder="np. Wynik: {{ $json.text }}" multiline rows={2} exprCtx={exprCtx} />
          )}
          {mode === 'json_path' && (
            <input spellCheck={false} value={node.transformExpr ?? ''} onChange={(e) => onChange({ transformExpr: e.target.value })} placeholder="np. tytul lub autor.imie" className={inpCls} />
          )}
          {mode === 'regex_replace' && (
            <div className="grid grid-cols-2 gap-1.5">
              <input spellCheck={false} value={node.transformPattern ?? ''} onChange={(e) => onChange({ transformPattern: e.target.value })} placeholder="Znajdź" className={inpCls} />
              <input spellCheck={false} value={node.transformReplacement ?? ''} onChange={(e) => onChange({ transformReplacement: e.target.value })} placeholder="Zamień na" className={inpCls} />
            </div>
          )}
        </div>
      );
    }

    case 'filter_gate': {
      const op = node.filterOp ?? 'not_empty';
      return (
        <div className="flex flex-col gap-2" onPointerDown={stop} onClick={stop}>
          <label className={lblCls}>
            <span>Które pole sprawdzić? (puste = cały tekst)</span>
            <input spellCheck={false} value={node.filterField ?? ''} onChange={(e) => onChange({ filterField: e.target.value })} placeholder="np. wynik lub status" className={inpCls} />
          </label>
          <NodeSelect
            value={op}
            onChange={(v) => onChange({ filterOp: v as CanvasNode['filterOp'] })}
            options={[
              { value: 'not_empty', label: 'Nie jest puste' },
              { value: 'contains', label: 'Zawiera tekst' },
              { value: 'equals', label: 'Jest równe' },
              { value: 'gt', label: 'Większe niż' },
              { value: 'lt', label: 'Mniejsze niż' },
            ]}
          />
          {op !== 'not_empty' && (
            <ExpressionInput value={node.filterValue ?? ''} onChange={(v) => onChange({ filterValue: v })} placeholder="Szukana wartość..." exprCtx={exprCtx} />
          )}
        </div>
      );
    }

    default:
      return null;
  }
};
