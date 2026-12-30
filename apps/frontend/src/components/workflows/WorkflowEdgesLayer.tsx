import React from 'react';
import type { WorkflowGraphEdge } from './workflowGraphCompiler.ts';
import type { CanvasNode } from './workflowTypes.ts';

export interface PortPoint { x: number; y: number; }
export interface PortRegistry { [key: string]: PortPoint; }

export const portKey = (nodeId: string, portId: string): string => `${nodeId}::${portId}`;

export function measurePorts(
  canvasEl: HTMLElement | null,
  pan: { x: number; y: number },
  zoom: number,
): PortRegistry {
  const out: PortRegistry = {};
  if (!canvasEl) return out;
  const baseRect = canvasEl.getBoundingClientRect();
  const els = canvasEl.querySelectorAll<HTMLElement>('[data-port-node-id][data-port-id]');
  for (const el of els) {
    const nodeId = el.getAttribute('data-port-node-id');
    const portId = el.getAttribute('data-port-id');
    if (!nodeId || !portId) continue;
    const r = el.getBoundingClientRect();
    out[portKey(nodeId, portId)] = {
      x: (r.left + r.width / 2 - baseRect.left - pan.x) / zoom,
      y: (r.top + r.height / 2 - baseRect.top - pan.y) / zoom,
    };
  }
  return out;
}

export function findSnapPort(
  worldPt: PortPoint,
  ports: PortRegistry,
  canvasEl: HTMLElement | null,
  sourceNodeId: string,
  sourceDir: 'in' | 'out',
  radiusWorld = 28,
): { nodeId: string; portId: string; point: PortPoint } | null {
  if (!canvasEl) return null;
  let best: { nodeId: string; portId: string; point: PortPoint; dist: number } | null = null;
  const els = canvasEl.querySelectorAll<HTMLElement>('[data-port-node-id][data-port-id][data-port-direction]');
  for (const el of els) {
    const nodeId = el.getAttribute('data-port-node-id');
    const portId = el.getAttribute('data-port-id');
    const dir = el.getAttribute('data-port-direction') as 'in' | 'out' | null;
    if (!nodeId || !portId || !dir) continue;
    if (nodeId === sourceNodeId || dir === sourceDir) continue;
    const pt = ports[portKey(nodeId, portId)];
    if (!pt) continue;
    const dist = Math.hypot(pt.x - worldPt.x, pt.y - worldPt.y);
    if (dist <= radiusWorld && (!best || dist < best.dist)) {
      best = { nodeId, portId, point: pt, dist };
    }
  }
  return best ? { nodeId: best.nodeId, portId: best.portId, point: best.point } : null;
}

interface WorkflowEdgesLayerProps {
  nodes: CanvasNode[];
  edges: WorkflowGraphEdge[];
  ports: PortRegistry;
  selectedEdgeId: string | null;
  connectingFrom: { nodeId: string; portId: string; direction: 'in' | 'out' } | null;
  cursorWorld: PortPoint | null;
  snapTarget: { nodeId: string; portId: string; point: PortPoint } | null;
  onSelectEdge: (edgeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
  onInsertOnEdge?: (edgeId: string) => void;
}

function bezierPoint(a: PortPoint, b: PortPoint, t: number): PortPoint {
  const dx = Math.max(48, Math.abs(b.x - a.x) * 0.45);
  const c1x = a.x + dx;
  const c2x = b.x - dx;
  const mt = 1 - t;
  return {
    x: mt * mt * mt * a.x + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t * t * t * b.x,
    y: mt * mt * mt * a.y + 3 * mt * mt * t * a.y + 3 * mt * t * t * b.y + t * t * t * b.y,
  };
}

function bezierPath(a: PortPoint, b: PortPoint): { d: string; mid: PortPoint; third: PortPoint } {
  const dx = Math.max(48, Math.abs(b.x - a.x) * 0.45);
  return {
    d: `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`,
    mid: bezierPoint(a, b, 0.5),
    third: bezierPoint(a, b, 0.33),
  };
}

export const WorkflowEdgesLayer: React.FC<WorkflowEdgesLayerProps> = ({
  nodes, edges, ports, selectedEdgeId, connectingFrom, cursorWorld, snapTarget,
  onSelectEdge, onDeleteEdge, onInsertOnEdge,
}) => {
  const fallbackOut = (node: CanvasNode | undefined, handle?: string): PortPoint | null => {
    if (!node) return null;
    const w = node.kind === 'connector' || node.kind === 'tool' || node.kind === 'mcp_tool' ? 312 : 296;
    const yOff = handle === 'yes' ? 68 : handle === 'no' ? 120 : 88;
    return { x: node.x + w, y: node.y + yOff };
  };
  const fallbackIn = (node: CanvasNode | undefined): PortPoint | null =>
    node ? { x: node.x, y: node.y + 88 } : null;

  let liveA: PortPoint | null = null;
  let liveB: PortPoint | null = null;
  if (connectingFrom) {
    const startPt = ports[portKey(connectingFrom.nodeId, connectingFrom.portId)];
    const endPt = snapTarget?.point ?? cursorWorld;
    if (startPt && endPt) {
      liveA = connectingFrom.direction === 'out' ? startPt : endPt;
      liveB = connectingFrom.direction === 'out' ? endPt : startPt;
    }
  }

  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
      {edges.map((e) => {
        const aNode = nodes.find((n) => n.id === e.from);
        const bNode = nodes.find((n) => n.id === e.to);
        const p1 = ports[portKey(e.from, e.sourceHandle ?? 'out')] ?? ports[portKey(e.from, 'out')] ?? fallbackOut(aNode, e.sourceHandle);
        const p2 = ports[portKey(e.to, 'in')] ?? fallbackIn(bNode);
        if (!p1 || !p2) return null;
        const { d, mid, third } = bezierPath(p1, p2);
        const isSel = selectedEdgeId === e.id;
        const isRunning = aNode?.runState === 'running' || bNode?.runState === 'running';
        const stroke = isSel
          ? '#3B82F6'
          : e.sourceHandle === 'yes'
            ? 'rgba(52,211,153,0.85)'
            : e.sourceHandle === 'no'
              ? 'rgba(251,113,133,0.85)'
              : 'rgba(148,163,184,0.45)';
        const pulseColor = e.sourceHandle === 'yes' ? '#34D399' : '#60A5FA';

        return (
          <g key={e.id} className="pointer-events-auto cursor-pointer" onClick={(ev) => { ev.stopPropagation(); onSelectEdge(e.id); }}>
            <path d={d} fill="none" stroke="transparent" strokeWidth={16} />
            <path d={d} fill="none" stroke={stroke} strokeWidth={isSel ? 2.5 : 1.9} />
            {isRunning && (
              <path
                d={d}
                fill="none"
                stroke={pulseColor}
                strokeWidth={2.5}
                strokeDasharray="6 6"
                style={{ animation: 'nx-flow-dash 0.7s linear infinite' }}
              />
            )}
            {(e.sourceHandle === 'yes' || e.sourceHandle === 'no') && (
              <g transform={`translate(${third.x}, ${third.y})`}>
                <rect
                  x={-16} y={-9} width={32} height={18} rx={9}
                  fill={e.sourceHandle === 'yes' ? '#064e3b' : '#4c0519'}
                  stroke={e.sourceHandle === 'yes' ? '#34d399' : '#fb7185'}
                  strokeWidth={1}
                />
                <text x={0} y={3.5} textAnchor="middle" fill={e.sourceHandle === 'yes' ? '#6ee7b7' : '#fda4af'} fontSize={9.5} fontWeight={600}>
                  {e.sourceHandle === 'yes' ? 'Tak' : 'Nie'}
                </text>
              </g>
            )}
            {isSel && (
              <g transform={`translate(${mid.x}, ${mid.y})`}>
                <rect x={-26} y={-12} width={52} height={24} rx={12} fill="#131317" stroke="rgba(255,255,255,0.18)" strokeWidth={1} />
                <g onClick={(ev) => { ev.stopPropagation(); onInsertOnEdge?.(e.id); }}>
                  <circle cx={-12} cy={0} r={9} fill="#3B82F6" />
                  <text x={-12} y={4} textAnchor="middle" fill="#fff" fontSize={13} fontWeight={700}>+</text>
                </g>
                <g onClick={(ev) => { ev.stopPropagation(); onDeleteEdge(e.id); }}>
                  <circle cx={12} cy={0} r={9} fill="#e11d48" />
                  <text x={12} y={3.5} textAnchor="middle" fill="#fff" fontSize={12} fontWeight={700}>×</text>
                </g>
              </g>
            )}
          </g>
        );
      })}
      {liveA && liveB && (
        <path
          d={bezierPath(liveA, liveB).d}
          fill="none"
          stroke={snapTarget ? '#34d399' : '#60A5FA'}
          strokeWidth={snapTarget ? 2.5 : 2}
          strokeDasharray={snapTarget ? undefined : '6 4'}
          className="pointer-events-none"
        />
      )}
    </svg>
  );
};
