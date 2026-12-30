import React, { useState } from 'react';
import { Lock, Maximize2, Play, Trash2, Unlock } from 'lucide-react';
import type { Bot as BotType } from '../../types/bot';
import type { ConnectorView } from '../../utils/connectorsApi.ts';
import { McpSchemaForm } from './McpSchemaForm.tsx';
import { WorkflowCoreBody } from './WorkflowCoreBody.tsx';
import { isAutomationKind, WorkflowAutomationBody } from './WorkflowAutomationBody.tsx';
import { WorkflowMediaBody } from './WorkflowMediaBody.tsx';
import { AgentSubNodesLayer } from './AgentSubNodesLayer.tsx';
import { WorkflowNodeResultPill } from './WorkflowNodeResultPill.tsx';
import { getNodeMeta, getPortToneClasses } from './workflowNodeMeta.ts';
import { humanizeToolTitle } from './humanizeNodeLabels.ts';
import type { PreviewExpressionContext } from './expressionPreview.ts';
import type { AttachedToolRef, CanvasNode, WorkflowModelOption } from './workflowTypes.ts';

export type { CanvasNode } from './workflowTypes.ts';

export interface WorkflowNodeCardProps {
  node: CanvasNode;
  selected: boolean;
  zoom?: number;
  inspectMode?: boolean;
  exprCtx: PreviewExpressionContext;
  bots: BotType[];
  models: WorkflowModelOption[];
  connectors: ConnectorView[];
  snapTargetPort?: { nodeId: string; portId: string } | null;
  connectingDirection?: 'in' | 'out' | null;
  onSelect: (opts?: { shiftKey?: boolean }) => void;
  onChange: (patch: Partial<CanvasNode>) => void;
  onDelete?: () => void;
  onRunStep: (opts?: { approved?: boolean }) => void;
  onTestTool?: (ref: AttachedToolRef) => void;
  onOpenFocus: () => void;
  onStartDrag: (e: React.PointerEvent) => void;
  onPortPointerDown: (e: React.PointerEvent, portId: string, direction: 'in' | 'out') => void;
}

function getAmbientGlow(kind: string): string {
  if (kind === 'trigger') return 'rgba(251,191,36,0.16)';
  if (kind === 'agent' || kind === 'llm') return 'rgba(139,92,246,0.18)';
  if (kind === 'document' || kind === 'presentation' || kind === 'quiz') return 'rgba(59,130,246,0.18)';
  if (kind === 'image' || kind === 'flow_image') return 'rgba(16,185,129,0.18)';
  if (kind === 'video' || kind === 'flow_video') return 'rgba(244,63,94,0.18)';
  if (kind === 'output') return 'rgba(132,204,22,0.16)';
  return 'rgba(6,182,212,0.16)';
}

function getPortGlyph(tone: 'text' | 'media' | 'doc'): string {
  if (tone === 'media') return '🖼';
  if (tone === 'doc') return '📄';
  return 'T';
}

export const WorkflowNodeCard: React.FC<WorkflowNodeCardProps> = ({
  node, selected, zoom = 1, inspectMode, exprCtx, bots, models, connectors, snapTargetPort, connectingDirection,
  onSelect, onChange, onDelete, onRunStep, onTestTool, onOpenFocus, onStartDrag, onPortPointerDown,
}) => {
  const [editingLabel, setEditingLabel] = useState(false);
  const meta = getNodeMeta(node.kind);
  const Icon = meta.Icon;
  const isMcp = node.kind === 'connector' || node.kind === 'tool' || node.kind === 'mcp_tool' || node.kind.startsWith('notebooklm_');
  const isMedia = node.kind === 'image' || node.kind === 'flow_image' || node.kind === 'video' || node.kind === 'flow_video';
  const isCond = node.kind === 'condition';
  const mcpPropCount = Object.keys(((node.inputSchema?.properties ?? {}) as Record<string, unknown>)).length;
  const widthCls = isMcp ? (mcpPropCount > 0 ? 'w-[312px]' : 'w-[260px]') : 'w-[296px]';
  const displayTitle = node.toolName && node.label === node.toolName ? humanizeToolTitle(node.toolName).title : node.label;

  const statusRing =
    node.runState === 'running' ? 'border-amber-400/75 shadow-[0_0_28px_rgba(251,191,36,0.28)]' :
    node.runState === 'completed' ? 'border-emerald-500/50' :
    node.runState === 'failed' ? 'border-rose-500/60' :
    node.runState === 'waiting_approval' ? 'border-amber-500/60' :
    node.runState === 'filtered' ? 'border-sky-500/50' :
    selected ? 'border-[#3B82F6]/90 shadow-[0_0_0_2px_rgba(59,130,246,0.35),0_18px_48px_rgba(0,0,0,0.65)]' :
    'border-white/[0.08] hover:border-white/[0.16]';

  const portToneCls = getPortToneClasses(meta.portTone);
  const portGlyph = getPortGlyph(meta.portTone);
  const portCls = (portId: string, dir: 'in' | 'out', extraColor = '') => {
    const isSnap = snapTargetPort?.nodeId === node.id && snapTargetPort.portId === portId;
    const isCompat = connectingDirection && connectingDirection !== dir;
    return `absolute z-20 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full border-2 text-[9px] font-bold text-zinc-200 shadow-md transition cursor-crosshair hover:ring-4 hover:ring-white/10 ${
      isSnap ? 'scale-125 border-emerald-300 bg-emerald-400 text-zinc-950 shadow-[0_0_12px_rgba(52,211,153,0.9)]' :
      isCompat ? 'scale-110 border-[#3B82F6] bg-[#3B82F6]/85 text-white' :
      extraColor || portToneCls
    }`;
  };

  const actionsVisible = selected || Boolean(node.locked);

  return (
    <div
      style={{ left: node.x, top: node.y }}
      className={`group absolute select-none ${widthCls} ${selected ? 'z-20' : 'z-10'}`}
      onPointerDown={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest('input, textarea, select, button, a, label, [data-port-id], [data-no-drag]')) return;
        const active = document.activeElement as HTMLElement | null;
        if (active && ['input', 'textarea', 'select'].includes(active.tagName.toLowerCase())) {
          active.blur();
        }
        onSelect({ shiftKey: e.shiftKey });
        if (!node.locked) onStartDrag(e);
      }}
      onClick={(e) => { e.stopPropagation(); }}
    >
      {/* Prominent floating header above card */}
      <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border shadow-sm ${meta.chipBg}`}>
            <Icon className={`h-3.5 w-3.5 ${meta.color}`} />
          </span>
          {editingLabel ? (
            <input
              autoFocus
              spellCheck={false}
              value={node.label}
              onChange={(e) => onChange({ label: e.target.value })}
              onBlur={() => setEditingLabel(false)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') setEditingLabel(false); }}
              className="w-40 rounded-lg border border-[#3B82F6]/60 bg-[#0D0D10] px-2 py-0.5 text-[13px] font-semibold text-zinc-100 outline-none"
            />
          ) : (
            <span
              onDoubleClick={(e) => { e.stopPropagation(); setEditingLabel(true); }}
              title="Kliknij dwukrotnie, aby zmienić nazwę"
              className="truncate text-[13px] font-semibold tracking-tight text-zinc-100 cursor-text"
            >
              {displayTitle}
            </span>
          )}
        </div>
        <div className={`flex shrink-0 items-center gap-0.5 transition-opacity ${actionsVisible ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
          {node.lastCostEstimate !== undefined && node.lastCostEstimate > 0 && (
            <span className="mr-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9.5px] text-amber-300">${node.lastCostEstimate.toFixed(2)}</span>
          )}
          <button type="button" data-no-drag="true" title="Rozwiń (Focus Modal)" onClick={(e) => { e.stopPropagation(); onOpenFocus(); }} className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer">
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button type="button" data-no-drag="true" title={node.locked ? 'Odblokuj' : 'Zablokuj'} onClick={(e) => { e.stopPropagation(); onChange({ locked: !node.locked }); }} className={`rounded-md p-1 hover:bg-white/10 cursor-pointer ${node.locked ? 'text-amber-400' : 'text-zinc-400 hover:text-zinc-200'}`}>
            {node.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>
          {onDelete && !node.locked && (
            <button type="button" data-no-drag="true" title="Usuń węzeł" onClick={(e) => { e.stopPropagation(); onDelete(); }} className="rounded-md p-1 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Glass-obsidian card shell with ports */}
      <div className="relative">
        {node.kind !== 'trigger' && (
          <div
            data-port-node-id={node.id}
            data-port-id="in"
            data-port-direction="in"
            title="Wejście"
            onPointerDown={(e) => { e.stopPropagation(); onPortPointerDown(e, 'in', 'in'); }}
            style={{ left: -10, top: '50%' }}
            className={portCls('in', 'in')}
          >
            <span className="pointer-events-none leading-none">{portGlyph}</span>
          </div>
        )}

        {isCond ? (
          <>
            <div
              data-port-node-id={node.id}
              data-port-id="yes"
              data-port-direction="out"
              title="Tak"
              onPointerDown={(e) => { e.stopPropagation(); onPortPointerDown(e, 'yes', 'out'); }}
              style={{ right: -10, top: '34%' }}
              className={portCls('yes', 'out', 'border-emerald-400/80 bg-[#0D1A15] text-emerald-300 hover:bg-emerald-400 hover:text-zinc-950')}
            >
              <span className="pointer-events-none leading-none">✓</span>
            </div>
            <div
              data-port-node-id={node.id}
              data-port-id="no"
              data-port-direction="out"
              title="Nie"
              onPointerDown={(e) => { e.stopPropagation(); onPortPointerDown(e, 'no', 'out'); }}
              style={{ right: -10, top: '68%' }}
              className={portCls('no', 'out', 'border-rose-400/80 bg-[#1D0F13] text-rose-300 hover:bg-rose-400 hover:text-zinc-950')}
            >
              <span className="pointer-events-none leading-none">✕</span>
            </div>
          </>
        ) : (
          <div
            data-port-node-id={node.id}
            data-port-id="out"
            data-port-direction="out"
            title="Wyjście"
            onPointerDown={(e) => { e.stopPropagation(); onPortPointerDown(e, 'out', 'out'); }}
            style={{ right: -10, top: '50%' }}
            className={portCls('out', 'out')}
          >
            <span className="pointer-events-none leading-none">{portGlyph}</span>
          </div>
        )}

        <div className={`relative overflow-visible rounded-[20px] border bg-gradient-to-b from-[#17181E] to-[#111216] shadow-[0_18px_48px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.08)] transition ${statusRing}`}>
          {/* Top accent & ambient radial glow */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[20px]">
            <div className={`h-[2px] w-full bg-gradient-to-r ${meta.accentGradient}`} />
            <div
              className="absolute -top-12 left-1/2 h-28 w-56 -translate-x-1/2 rounded-full blur-2xl"
              style={{ background: getAmbientGlow(node.kind) }}
            />
          </div>

          <div className="relative p-3.5">
            {isMcp ? (
              <McpSchemaForm toolName={node.toolName} inputSchema={node.inputSchema} values={node.toolArgs ?? {}} onChange={(next) => onChange({ toolArgs: next })} exprCtx={exprCtx} />
            ) : isAutomationKind(node.kind) ? (
              <WorkflowAutomationBody node={node} onChange={onChange} exprCtx={exprCtx} />
            ) : isMedia ? (
              <WorkflowMediaBody node={node} onChange={onChange} exprCtx={exprCtx} onApproveAndRun={() => onRunStep({ approved: true })} />
            ) : (
              <WorkflowCoreBody node={node} onChange={onChange} exprCtx={exprCtx} bots={bots} models={models} connectors={connectors} />
            )}

            <WorkflowNodeResultPill node={node} inspectMode={inspectMode} onOpenFocus={onOpenFocus} />

            <div className="mt-3 pt-1">
              <button
                type="button"
                data-no-drag="true"
                onClick={(e) => { e.stopPropagation(); onRunStep(); }}
                className={
                  node.kind === 'trigger'
                    ? 'flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-zinc-100 text-[12px] font-semibold text-zinc-950 shadow-[0_4px_20px_rgba(255,255,255,0.16)] transition hover:bg-white cursor-pointer'
                    : 'flex h-8 w-full items-center justify-center gap-1.5 rounded-xl bg-[#22222A] text-[11.5px] font-medium text-zinc-200 transition hover:bg-[#2C2C36] hover:text-white cursor-pointer'
                }
              >
                <Play className="h-3 w-3 fill-current" />
                {node.runState === 'running' ? 'Wykonywanie...' : node.kind === 'trigger' ? 'Uruchom teraz' : 'Uruchom krok'}
              </button>
              {node.lastDurationMs !== undefined && node.runState !== 'running' && (
                <div className="mt-1 text-center font-mono text-[9.5px] text-zinc-500">{node.lastDurationMs} ms</div>
              )}
            </div>
          </div>
        </div>
      </div>

      {node.kind === 'agent' && (
        <AgentSubNodesLayer node={node} zoom={zoom} models={models} connectors={connectors} onChange={onChange} onTestTool={onTestTool} />
      )}
    </div>
  );
};
