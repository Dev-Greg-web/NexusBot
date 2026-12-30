import React, { useState } from 'react';
import { Pin, Play, Plus, X } from 'lucide-react';
import { pinArtifactToChat } from '../../hooks/usePinnedArtifacts.ts';
import type { Bot } from '../../types/bot';
import type { ConnectorView } from '../../utils/connectorsApi.ts';
import { extractSchemaTree, type PreviewExpressionContext } from './expressionPreview.ts';
import { McpSchemaForm } from './McpSchemaForm.tsx';
import { WorkflowCoreBody } from './WorkflowCoreBody.tsx';
import { isAutomationKind, WorkflowAutomationBody } from './WorkflowAutomationBody.tsx';
import { WorkflowMediaBody } from './WorkflowMediaBody.tsx';
import { formatOutputText, type CanvasNode, type WorkflowModelOption } from './workflowTypes.ts';

interface WorkflowNodeFocusModalProps {
  node: CanvasNode;
  upstreamNodes: CanvasNode[];
  exprCtx: PreviewExpressionContext;
  bots: Bot[];
  models: WorkflowModelOption[];
  connectors: ConnectorView[];
  onChange: (patch: Partial<CanvasNode>) => void;
  onRunStep: (target?: CanvasNode, opts?: { approved?: boolean }) => void;
  onClose: () => void;
}

export const WorkflowNodeFocusModal: React.FC<WorkflowNodeFocusModalProps> = ({
  node, upstreamNodes, exprCtx, bots, models, connectors, onChange, onRunStep, onClose,
}) => {
  const [inTab, setInTab] = useState<'schema' | 'json'>('schema');
  const [outTab, setOutTab] = useState<'preview' | 'json'>('preview');

  const isMcp = node.kind === 'connector' || node.kind === 'tool' || node.kind === 'mcp_tool' || node.kind.startsWith('notebooklm_');
  const isMedia = node.kind === 'image' || node.kind === 'flow_image' || node.kind === 'video' || node.kind === 'flow_video';
  const outStr = formatOutputText(node.lastOutput);
  const outJsonStr = formatOutputText(node.lastJson ?? node.lastOutput);

  const insertExprIntoPrompt = (expr: string) => {
    const cur = node.prompt ?? '';
    onChange({ prompt: cur ? `${cur} ${expr}` : expr });
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className="flex h-[82vh] w-[92vw] max-w-6xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0D0D12] text-zinc-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 bg-[#121218] px-4 py-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="rounded bg-indigo-500/20 px-2 py-0.5 font-mono text-[10px] text-indigo-300">{node.kind}</span>
            <h3 className="text-sm font-semibold text-white">{node.label}</h3>
            {node.lastDurationMs !== undefined && (
              <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">{node.lastDurationMs} ms</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onRunStep(node)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current" /> Uruchom krok
            </button>
            <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 3 Columns */}
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-white/10 md:grid-cols-3 md:divide-x md:divide-y-0">
          {/* Left: INPUT */}
          <div className="flex min-h-0 flex-col bg-[#0F0F15]">
            <div className="flex items-center justify-between border-b border-white/10 px-3 py-2 text-[11px]">
              <span className="font-semibold uppercase tracking-wider text-zinc-400">Input</span>
              <div className="flex rounded-lg bg-white/5 p-0.5 text-[10px]">
                <button type="button" onClick={() => setInTab('schema')} className={`rounded px-2 py-0.5 cursor-pointer ${inTab === 'schema' ? 'bg-white/15 text-white' : 'text-zinc-400'}`}>Schema</button>
                <button type="button" onClick={() => setInTab('json')} className={`rounded px-2 py-0.5 cursor-pointer ${inTab === 'json' ? 'bg-white/15 text-white' : 'text-zinc-400'}`}>JSON</button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-3 text-[11px]">
              {upstreamNodes.length === 0 ? (
                <p className="text-zinc-500">Brak podpiętych poprzednich węzłów.</p>
              ) : (
                upstreamNodes.map((up) => {
                  const data = up.lastJson ?? up.lastOutput;
                  if (data === undefined) {
                    return (
                      <div key={up.id} className="mb-3 rounded-xl border border-white/10 bg-white/[0.02] p-2.5">
                        <p className="mb-1.5 font-semibold text-zinc-200">{up.label}</p>
                        <button
                          type="button"
                          onClick={() => onRunStep(up)}
                          className="rounded-lg bg-white/10 px-2.5 py-1 text-[10.5px] text-zinc-200 hover:bg-indigo-500/30 cursor-pointer"
                        >
                          Uruchom poprzedni krok, aby podejrzeć dane
                        </button>
                      </div>
                    );
                  }
                  const tree = extractSchemaTree(data, `nodes.${up.id}.json`, 4);
                  return (
                    <div key={up.id} className="mb-3 last:mb-0">
                      <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">{up.label} ({up.id})</p>
                      {inTab === 'json' ? (
                        <pre className="overflow-auto rounded-lg bg-zinc-950 p-2 font-mono text-[10px] text-zinc-300">{formatOutputText(data)}</pre>
                      ) : (
                        <div className="flex flex-col gap-0.5">
                          {tree.map((item) => (
                            <div
                              key={item.expr}
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData('text/nexus-expr', item.expr);
                                e.dataTransfer.setData('text/plain', item.expr);
                              }}
                              style={{ paddingLeft: `${item.depth * 10 + 6}px` }}
                              className="group flex items-center gap-1.5 rounded-md py-1 pr-1.5 hover:bg-emerald-500/15 cursor-grab active:cursor-grabbing"
                            >
                              <span className="w-4 shrink-0 text-center font-mono text-[9.5px] text-emerald-400">{item.type}</span>
                              <span className="truncate font-mono text-zinc-200">{item.key}</span>
                              <span className="ml-auto truncate text-[9.5px] text-zinc-500">{item.preview}</span>
                              <button
                                type="button"
                                title={`Wstaw ${item.expr}`}
                                onClick={() => insertExprIntoPrompt(item.expr)}
                                className="rounded p-0.5 text-zinc-500 opacity-0 group-hover:opacity-100 hover:bg-emerald-500/20 hover:text-emerald-300 cursor-pointer"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Center: PARAMETERS */}
          <div className="flex min-h-0 flex-col bg-[#121218]">
            <div className="border-b border-white/10 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Parametry
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-4">
              {isMcp ? (
                <McpSchemaForm toolName={node.toolName} inputSchema={node.inputSchema} values={node.toolArgs ?? {}} onChange={(next) => onChange({ toolArgs: next })} exprCtx={exprCtx} />
              ) : isAutomationKind(node.kind) ? (
                <WorkflowAutomationBody node={node} onChange={onChange} exprCtx={exprCtx} />
              ) : isMedia ? (
                <WorkflowMediaBody node={node} onChange={onChange} exprCtx={exprCtx} onApproveAndRun={() => onRunStep(node, { approved: true })} />
              ) : (
                <WorkflowCoreBody node={node} onChange={onChange} exprCtx={exprCtx} bots={bots} models={models} connectors={connectors} />
              )}
              {node.kind === 'agent' && (
                <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/10 pt-3 text-[10px]">
                  <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
                    <p className="text-zinc-500">Chat Model</p>
                    <p className="truncate font-medium text-indigo-300">{node.model || 'Domyślny bota'}</p>
                  </div>
                  <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
                    <p className="text-zinc-500">Memory</p>
                    <p className="truncate font-medium text-emerald-300">{node.memoryMode ?? 'none'}</p>
                  </div>
                  <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2">
                    <p className="text-zinc-500">Tools (+)</p>
                    <p className="truncate font-medium text-cyan-300">{(node.attachedTools ?? []).length} aktywnych</p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: OUTPUT */}
          <div className="flex min-h-0 flex-col bg-[#0F0F15]">
            <div className="flex items-center justify-between border-b border-white/10 px-3 py-2 text-[11px]">
              <span className="font-semibold uppercase tracking-wider text-zinc-400">Output</span>
              <div className="flex items-center gap-1.5">
                {outStr && (
                  <button
                    type="button"
                    onClick={() => pinArtifactToChat({ id: `wf-${node.id}`, title: node.label, kind: node.kind, previewText: outStr.slice(0, 600), source: 'workflow' })}
                    className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                  >
                    <Pin className="h-2.5 w-2.5" /> Przypnij
                  </button>
                )}
                <div className="flex rounded-lg bg-white/5 p-0.5 text-[10px]">
                  <button type="button" onClick={() => setOutTab('preview')} className={`rounded px-2 py-0.5 cursor-pointer ${outTab === 'preview' ? 'bg-white/15 text-white' : 'text-zinc-400'}`}>Podgląd</button>
                  <button type="button" onClick={() => setOutTab('json')} className={`rounded px-2 py-0.5 cursor-pointer ${outTab === 'json' ? 'bg-white/15 text-white' : 'text-zinc-400'}`}>JSON</button>
                </div>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-3 text-[11px]">
              {node.lastError && (
                <div className="mb-2 rounded-xl border border-rose-500/40 bg-rose-950/40 p-3 text-rose-200">{node.lastError}</div>
              )}
              {outStr && !isMedia && outTab === 'preview' && (
                <div className="whitespace-pre-wrap rounded-xl border border-emerald-500/20 bg-emerald-950/25 p-3 font-mono text-[11px] text-emerald-200">{outStr}</div>
              )}
              {outStr && isMedia && /\.(png|jpe?g|webp)$/i.test(outStr) && outTab === 'preview' && (
                <img src={outStr} alt={node.label} className="w-full rounded-xl border border-white/10" />
              )}
              {outStr && isMedia && /\.(mp4|webm)$/i.test(outStr) && outTab === 'preview' && (
                <video src={outStr} controls className="w-full rounded-xl border border-white/10" />
              )}
              {outTab === 'json' && outJsonStr && (
                <pre className="overflow-auto rounded-xl bg-zinc-950 p-3 font-mono text-[10.5px] text-zinc-200">{outJsonStr}</pre>
              )}
              {!outStr && !node.lastError && (
                <p className="text-zinc-500">Uruchom ten krok, aby zobaczyć wynik.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
