import React from 'react';
import { Layers } from 'lucide-react';
import type { Bot } from '../../types/bot';
import type { ConnectorView } from '../../utils/connectorsApi.ts';
import { ExpressionInput } from './ExpressionInput.tsx';
import { NodeSelect } from './NodeSelect.tsx';
import type { PreviewExpressionContext } from './expressionPreview.ts';
import { DOCUMENT_THEMES, type CanvasNode, type WorkflowModelOption } from './workflowTypes.ts';

interface WorkflowCoreBodyProps {
  node: CanvasNode;
  onChange: (patch: Partial<CanvasNode>) => void;
  exprCtx: PreviewExpressionContext;
  bots: Bot[];
  models: WorkflowModelOption[];
  connectors: ConnectorView[];
}

const lblCls = 'flex flex-col gap-1 text-[10.5px] font-medium text-zinc-400';
const inpCls = 'w-full rounded-xl bg-white/[0.045] hover:bg-white/[0.07] px-3 py-2 text-[11.5px] text-zinc-100 placeholder:text-zinc-500 outline-none focus:ring-1 focus:ring-[#3B82F6]/60';

const EFFORT_PILLS = [
  { id: 'low', label: 'Szybki' },
  { id: 'medium', label: 'Zrównoważony' },
  { id: 'high', label: 'Dokładny' },
];

export const WorkflowCoreBody: React.FC<WorkflowCoreBodyProps> = ({ node, onChange, exprCtx, bots, models }) => {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  switch (node.kind) {
    case 'trigger': {
      const mode = node.triggerMode ?? 'manual';
      return (
        <div className="flex flex-col gap-2.5" onPointerDown={stop} onClick={stop}>
          <NodeSelect
            value={mode}
            onChange={(v) => onChange({ triggerMode: v as CanvasNode['triggerMode'] })}
            options={[
              { value: 'manual', label: '⚡ Ręczny' },
              { value: 'schedule', label: '🕒 Harmonogram' },
              { value: 'file_watch', label: '📁 Obserwacja folderu' },
              { value: 'webhook', label: '🔗 Webhook' },
            ]}
          />
          {mode === 'schedule' && (
            <input spellCheck={false} value={node.scheduleTime ?? '0 8 * * *'} onChange={(e) => onChange({ scheduleTime: e.target.value })} placeholder="np. 0 8 * * *" className={inpCls} />
          )}
          {mode === 'file_watch' && (
            <input spellCheck={false} value={node.watchPath ?? ''} onChange={(e) => onChange({ watchPath: e.target.value })} placeholder="Ścieżka folderu..." className={inpCls} />
          )}
          <ExpressionInput value={node.prompt ?? ''} onChange={(v) => onChange({ prompt: v })} placeholder="Temat lub dane startowe..." exprCtx={exprCtx} />
        </div>
      );
    }

    case 'prompt':
      return (
        <div className="flex flex-col gap-2" onPointerDown={stop} onClick={stop}>
          <ExpressionInput value={node.prompt ?? ''} onChange={(v) => onChange({ prompt: v })} placeholder="Wpisz tekst lub dane z poprzedniego kroku" multiline rows={3} exprCtx={exprCtx} />
          <label className="flex items-center gap-2 text-[11px] text-zinc-400 cursor-pointer">
            <input type="checkbox" checked={Boolean(node.injectMemory)} onChange={(e) => onChange({ injectMemory: e.target.checked })} className="accent-indigo-500" />
            Dołącz wspólną pamięć
          </label>
        </div>
      );

    case 'condition':
      return (
        <div className="flex flex-col gap-2" onPointerDown={stop} onClick={stop}>
          <NodeSelect
            value={node.conditionMode ?? 'deterministic'}
            onChange={(v) => onChange({ conditionMode: v as CanvasNode['conditionMode'] })}
            options={[
              { value: 'deterministic', label: 'Prosta reguła' },
              { value: 'llm_judge', label: 'Ocena przez AI' },
            ]}
          />
          {node.conditionMode === 'llm_judge' && (
            <NodeSelect
              value={node.model ?? ''}
              onChange={(v) => {
                const picked = models.find((m) => m.id === v);
                onChange({ model: v, provider: picked?.provider ?? 'auto' });
              }}
              options={[
                { value: '', label: 'Automatyczny (najlepszy)' },
                ...models.map((m) => ({ value: m.id, label: m.label, badge: m.provider })),
              ]}
            />
          )}
          <ExpressionInput value={node.conditionExpr ?? node.prompt ?? ''} onChange={(v) => onChange({ conditionExpr: v, prompt: v })} placeholder="Np. wynik zawiera słowo 'ważne'" exprCtx={exprCtx} />
        </div>
      );

    case 'approval':
      return (
        <div className="flex flex-col gap-2" onPointerDown={stop} onClick={stop}>
          <NodeSelect
            value={node.approvalPolicy ?? 'always'}
            onChange={(v) => onChange({ approvalPolicy: v as CanvasNode['approvalPolicy'] })}
            options={[
              { value: 'always', label: 'Zawsze wymagaj zgody' },
              { value: 'cost_above_threshold', label: 'Powyżej progu kosztu' },
              { value: 'mutating_only', label: 'Tylko gdy zmienia dane' },
            ]}
          />
          {node.approvalPolicy === 'cost_above_threshold' && (
            <input type="number" step="0.01" value={node.approvalThreshold ?? 0.05} onChange={(e) => onChange({ approvalThreshold: Number(e.target.value) })} className={inpCls} />
          )}
        </div>
      );

    case 'agent': {
      const bot = bots.find((b) => b.id === node.agentId);
      const initials = (bot?.name ?? 'AI').slice(0, 2).toUpperCase();
      return (
        <div className="flex flex-col gap-2.5" onPointerDown={stop} onClick={stop}>
          <div className="flex items-center gap-2.5 rounded-xl bg-white/[0.04] p-2">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500/80 to-violet-600/80 text-[12px] font-bold text-white shadow-inner">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[9.5px] font-medium uppercase tracking-wider text-zinc-500">Aktywny bot</p>
              <NodeSelect
                compact
                className="mt-0.5"
                value={node.agentId ?? ''}
                onChange={(v) => onChange({ agentId: v })}
                placeholder="Wybierz bota..."
                options={bots.map((b) => ({ value: b.id, label: b.name, subtitle: b.role || undefined }))}
              />
            </div>
          </div>
          <label className={lblCls}>
            <span>Co ma zrobić agent?</span>
            <ExpressionInput value={node.prompt ?? ''} onChange={(v) => onChange({ prompt: v })} placeholder="Napisz, co agent ma zrobić..." multiline rows={2} exprCtx={exprCtx} />
          </label>
        </div>
      );
    }

    case 'llm': {
      const effort = node.effort ?? 'low';
      return (
        <div className="flex flex-col gap-2.5" onPointerDown={stop} onClick={stop}>
          <label className={lblCls}>
            <span>Model AI</span>
            <NodeSelect
              value={node.model ?? ''}
              onChange={(v) => {
                const picked = models.find((m) => m.id === v);
                onChange({ model: v, provider: picked?.provider ?? 'auto' });
              }}
              options={[
                { value: '', label: 'Automatyczny (najlepszy)' },
                ...models.map((m) => ({ value: m.id, label: m.label, badge: m.provider })),
              ]}
            />
          </label>
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/[0.03] p-1">
            {EFFORT_PILLS.map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => onChange({ effort: pill.id })}
                className={`rounded-lg py-1 text-[10.5px] font-medium transition cursor-pointer ${
                  effort === pill.id ? 'bg-indigo-500/25 text-indigo-200 shadow-sm' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
          <ExpressionInput value={node.prompt ?? ''} onChange={(v) => onChange({ prompt: v })} placeholder="Polecenie dla AI..." multiline rows={2} exprCtx={exprCtx} />
        </div>
      );
    }

    case 'document': {
      const fmt = node.docFormat ?? 'pdf';
      const themeKey = node.docTheme ?? 'executive_navy';
      const themeObj = DOCUMENT_THEMES.find((t) => t.key === themeKey) ?? DOCUMENT_THEMES[0];
      return (
        <div className="flex flex-col gap-2.5" onPointerDown={stop} onClick={stop}>
          <div className="relative flex h-14 items-center gap-3 overflow-hidden rounded-xl bg-[#1A1B22] px-3 ring-1 ring-white/[0.06]">
            <div className="absolute inset-y-0 left-0 w-1.5" style={{ backgroundColor: themeObj.color }} />
            <span className="ml-1 rounded-lg px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-white shadow" style={{ backgroundColor: themeObj.color }}>
              {fmt}
            </span>
            <div className="flex flex-1 flex-col gap-1.5">
              <div className="h-1.5 w-3/4 rounded-full bg-white/25" />
              <div className="h-1 w-1/2 rounded-full bg-white/12" />
              <div className="h-1 w-2/3 rounded-full bg-white/10" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/[0.03] p-1">
            {(['pdf', 'docx', 'xlsx'] as const).map((f) => (
              <button key={f} type="button" onClick={() => onChange({ docFormat: f })} className={`rounded-lg py-1 text-[10.5px] font-semibold uppercase transition cursor-pointer ${fmt === f ? 'bg-blue-500/25 text-blue-200' : 'text-zinc-400 hover:text-zinc-200'}`}>
                {f}
              </button>
            ))}
          </div>
          <NodeSelect
            value={themeKey}
            onChange={(v) => onChange({ docTheme: v })}
            options={DOCUMENT_THEMES.map((t) => ({ value: t.key, label: t.label, swatch: t.color }))}
          />
          <ExpressionInput value={node.prompt ?? ''} onChange={(v) => onChange({ prompt: v })} placeholder="Treść / instrukcja dokumentu..." multiline rows={2} exprCtx={exprCtx} />
        </div>
      );
    }

    case 'quiz': {
      const qType = node.quizType ?? 'quiz';
      const qCount = node.quizCount ?? 5;
      return (
        <div className="flex flex-col gap-2.5" onPointerDown={stop} onClick={stop}>
          <div className="flex items-center justify-between rounded-xl bg-gradient-to-r from-violet-500/15 to-indigo-500/10 px-3 py-2 ring-1 ring-violet-400/20">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-violet-300" />
              <span className="text-[11.5px] font-semibold text-violet-100">{qType === 'flashcards' ? 'Fiszki SM-2' : 'Quiz wiedzy'}</span>
            </div>
            <span className="rounded-md bg-violet-500/25 px-2 py-0.5 text-[10.5px] font-bold text-violet-200">{qCount} pyt.</span>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/[0.03] p-1">
            {([['quiz', 'Quiz'], ['flashcards', 'Fiszki SM-2']] as const).map(([k, lbl]) => (
              <button key={k} type="button" onClick={() => onChange({ quizType: k })} className={`rounded-lg py-1 text-[10.5px] font-medium transition cursor-pointer ${qType === k ? 'bg-violet-500/25 text-violet-100' : 'text-zinc-400 hover:text-zinc-200'}`}>
                {lbl}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-4 gap-1">
            {[5, 10, 15, 20].map((cnt) => (
              <button key={cnt} type="button" onClick={() => onChange({ quizCount: cnt })} className={`rounded-lg py-1 text-[11px] font-semibold transition cursor-pointer ${qCount === cnt ? 'bg-white/15 text-white' : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08]'}`}>
                {cnt}
              </button>
            ))}
          </div>
          <ExpressionInput value={node.prompt ?? ''} onChange={(v) => onChange({ prompt: v })} placeholder="Temat lub źródło..." exprCtx={exprCtx} />
        </div>
      );
    }

    case 'asset':
    case 'resource':
      return <ExpressionInput value={node.sourceValue ?? node.prompt ?? ''} onChange={(v) => onChange({ sourceValue: v, prompt: v })} placeholder="Ścieżka pliku lub link..." exprCtx={exprCtx} />;

    case 'output':
      return (
        <div className="flex flex-col gap-2" onPointerDown={stop} onClick={stop}>
          <NodeSelect
            value={node.outputTarget ?? 'media_vault'}
            onChange={(v) => onChange({ outputTarget: v as CanvasNode['outputTarget'] })}
            options={[
              { value: 'media_vault', label: 'Galeria plików (Vault)' },
              { value: 'notification', label: 'Powiadomienie' },
              { value: 'save_file', label: 'Zapisz plik' },
              { value: 'open_canvas', label: 'Otwórz na ekranie' },
            ]}
          />
          <ExpressionInput value={node.outputTitle ?? node.prompt ?? ''} onChange={(v) => onChange({ outputTitle: v, prompt: v })} placeholder="Tytuł / opis wyniku..." exprCtx={exprCtx} />
        </div>
      );

    default:
      return <ExpressionInput value={node.prompt ?? ''} onChange={(v) => onChange({ prompt: v })} placeholder="Instrukcja lub dane z poprzedniego kroku..." multiline rows={2} exprCtx={exprCtx} />;
  }
};
