import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  findSnapPort,
  measurePorts,
  type PortPoint,
  type PortRegistry,
} from './WorkflowEdgesLayer.tsx';
import type { WorkflowGraphEdge } from './workflowGraphCompiler.ts';
import { deleteSelectedNodes } from './workflowBulkOps.ts';
import type { CanvasNode } from './workflowTypes.ts';

export interface MarqueeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface UseWorkflowInteractionsOpts {
  canvasRef: React.RefObject<HTMLDivElement | null>;
  nodes: CanvasNode[];
  edges: WorkflowGraphEdge[];
  pan: { x: number; y: number };
  zoom: number;
  activeTabId: string;
  selectedIds: string[];
  selectedEdgeId: string | null;
  commitGraph: (nextNodes: CanvasNode[], nextEdges: WorkflowGraphEdge[]) => void;
  updateNodes: (fn: (nodes: CanvasNode[]) => CanvasNode[]) => void;
  undo: () => void;
  redo: () => void;
  closeAllPopovers: () => void;
  setFocusNodeId: (id: string | null) => void;
  setSelectedIds: React.Dispatch<React.SetStateAction<string[]>>;
  setSelectedEdgeId: (id: string | null) => void;
  setStatus: (msg: string | null) => void;
}

export function useWorkflowInteractions(opts: UseWorkflowInteractionsOpts) {
  const {
    canvasRef, nodes, edges, pan, zoom, activeTabId,
    selectedIds, selectedEdgeId, commitGraph, updateNodes,
    undo, redo, closeAllPopovers, setFocusNodeId, setSelectedIds,
    setSelectedEdgeId, setStatus,
  } = opts;

  const [connectingFrom, setConnectingFrom] = useState<{ nodeId: string; portId: string; direction: 'in' | 'out' } | null>(null);
  const [cursorWorld, setCursorWorld] = useState<PortPoint | null>(null);
  const [snapTarget, setSnapTarget] = useState<{ nodeId: string; portId: string; point: PortPoint } | null>(null);
  const [ports, setPorts] = useState<PortRegistry>({});
  const [marqueeBox, setMarqueeBox] = useState<MarqueeRect | null>(null);
  const dragRef = useRef<{
    sx: number; sy: number; moved: boolean;
    items: Array<{ id: string; nx: number; ny: number }>;
  } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setPorts(measurePorts(canvasRef.current, pan, zoom)));
    return () => cancelAnimationFrame(raf);
  }, [canvasRef, nodes, edges, pan, zoom, activeTabId]);

  useEffect(() => {
    if (!connectingFrom) return;
    const onMove = (e: PointerEvent) => {
      if (!canvasRef.current) return;
      const rect = canvasRef.current.getBoundingClientRect();
      const wp = { x: (e.clientX - rect.left - pan.x) / zoom, y: (e.clientY - rect.top - pan.y) / zoom };
      setCursorWorld(wp);
      setSnapTarget(findSnapPort(wp, ports, canvasRef.current, connectingFrom.nodeId, connectingFrom.direction, 28));
    };
    const onUp = () => {
      if (snapTarget && snapTarget.nodeId !== connectingFrom.nodeId) {
        const fromId = connectingFrom.direction === 'out' ? connectingFrom.nodeId : snapTarget.nodeId;
        const fromPort = connectingFrom.direction === 'out' ? connectingFrom.portId : snapTarget.portId;
        const toId = connectingFrom.direction === 'out' ? snapTarget.nodeId : connectingFrom.nodeId;
        const handle: 'yes' | 'no' | undefined = fromPort === 'yes' || fromPort === 'no' ? fromPort : undefined;
        if (!edges.some((ed) => ed.from === fromId && ed.to === toId && (ed.sourceHandle ?? 'out') === fromPort)) {
          commitGraph(nodes, [...edges, { id: `e-${Date.now().toString(36)}`, from: fromId, to: toId, sourceHandle: handle }]);
        }
      }
      setConnectingFrom(null); setCursorWorld(null); setSnapTarget(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
  }, [canvasRef, connectingFrom, snapTarget, pan, zoom, ports, nodes, edges, commitGraph]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { closeAllPopovers(); setFocusNodeId(null); setConnectingFrom(null); return; }
      const el = document.activeElement as HTMLElement | null;
      if (['input', 'textarea', 'select'].includes(el?.tagName?.toLowerCase() ?? '') || el?.isContentEditable) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if (selectedEdgeId) { e.preventDefault(); commitGraph(nodes, edges.filter((ed) => ed.id !== selectedEdgeId)); setSelectedEdgeId(null); return; }
      if (selectedIds.length > 0) {
        e.preventDefault();
        const result = deleteSelectedNodes(nodes, edges, selectedIds);
        if (result.deletedCount === 0) { setStatus('Zaznaczone węzły są zablokowane'); return; }
        commitGraph(result.nodes, result.edges);
        setSelectedIds(result.remainingSelectedIds);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedEdgeId, selectedIds, nodes, edges, closeAllPopovers, commitGraph, undo, redo, setFocusNodeId, setSelectedEdgeId, setSelectedIds, setStatus]);

  const startNodeDrag = useCallback((n: CanvasNode, e: React.PointerEvent) => {
    const activeIds = selectedIds.includes(n.id) ? selectedIds : [n.id];
    const group = nodes
      .filter((x) => activeIds.includes(x.id) && !x.locked)
      .map((x) => ({ id: x.id, nx: x.x, ny: x.y }));
    if (group.length === 0) return;

    dragRef.current = { sx: e.clientX, sy: e.clientY, moved: false, items: group };
    const onMove = (ev: PointerEvent) => {
      const d = dragRef.current; if (!d) return;
      const dx = ev.clientX - d.sx; const dy = ev.clientY - d.sy;
      if (!d.moved && Math.hypot(dx, dy) < 5) return;
      d.moved = true;
      const map = new Map(d.items.map((it) => [it.id, it]));
      updateNodes((list) => list.map((x) => {
        const it = map.get(x.id);
        return it ? { ...x, x: it.nx + dx / zoom, y: it.ny + dy / zoom } : x;
      }));
    };
    const onUp = () => {
      if (dragRef.current?.moved) suppressClickRef.current = true;
      dragRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [nodes, selectedIds, updateNodes, zoom]);

  const startMarquee = useCallback((e: React.PointerEvent) => {
    const active = document.activeElement as HTMLElement | null;
    if (active && ['input', 'textarea', 'select'].includes(active.tagName.toLowerCase())) active.blur();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const startX = e.clientX - rect.left;
    const startY = e.clientY - rect.top;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const curX = ev.clientX - rect.left;
      const curY = ev.clientY - rect.top;
      if (!moved && Math.hypot(curX - startX, curY - startY) < 6) return;
      moved = true;
      const left = Math.min(startX, curX);
      const top = Math.min(startY, curY);
      const width = Math.abs(curX - startX);
      const height = Math.abs(curY - startY);
      setMarqueeBox({ left, top, width, height });

      const wx1 = (left - pan.x) / zoom;
      const wy1 = (top - pan.y) / zoom;
      const wx2 = (left + width - pan.x) / zoom;
      const wy2 = (top + height - pan.y) / zoom;
      const hits = nodes
        .filter((n) => n.x + 288 >= wx1 && n.x <= wx2 && n.y + 210 >= wy1 && n.y <= wy2)
        .map((n) => n.id);
      setSelectedIds(hits);
    };

    const onUp = () => {
      if (moved) suppressClickRef.current = true;
      setMarqueeBox(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [canvasRef, nodes, pan, zoom, setSelectedIds]);

  return {
    connectingFrom, setConnectingFrom, cursorWorld, snapTarget, ports,
    marqueeBox, startNodeDrag, startMarquee, suppressClickRef,
  };
}
