import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Bot } from '../../types/bot';
import { fetchAgentsApi } from '../../utils/agentsApi.ts';
import { listConnectors, type ConnectorView } from '../../utils/connectorsApi.ts';
import { useModelCatalog } from '../../hooks/useModelCatalog.ts';
import {
  createWorkflow, deleteWorkflow, listWorkflows, previewWorkflowStep,
  resumeWorkflowRun, runWorkflow, runWorkflowAiBuilder, updateWorkflow, type WorkflowTemplate,
} from '../../utils/workflowsApi.ts';
import { WorkflowNodeCard, type CanvasNode } from './WorkflowNodeCard.tsx';
import { WorkflowNodeFocusModal } from './WorkflowNodeFocusModal.tsx';
import { WorkflowChangePreview } from './WorkflowChangePreview.tsx';
import { WorkflowRevisionsDrawer } from './WorkflowRevisionsDrawer.tsx';
import { WorkflowTabsBar } from './WorkflowTabsBar.tsx';
import { WorkflowsTopBar } from './WorkflowsTopBar.tsx';
import { WorkflowAiBar } from './WorkflowAiBar.tsx';
import { WorkflowEdgeInsertModal } from './WorkflowEdgeInsertModal.tsx';
import { SelectionBulkBar } from './SelectionBulkBar.tsx';
import type { WorkspaceItem } from '../../utils/workspacesApi.ts';
import { WorkflowsDock } from './WorkflowsDock.tsx';
import { WorkflowEdgesLayer } from './WorkflowEdgesLayer.tsx';
import { useWorkflowInteractions } from './useWorkflowInteractions.ts';
import { applyNodePatch, getLastSavedWorkflowId, hydrateSavedNodes, setLastSavedWorkflowId, useWorkflowAutoSave } from './useWorkflowAutoSave.ts';
import { useWorkflowLiveSse } from './useWorkflowLiveSse.ts';
import { compileWorkflowGraph, extractWorkflowVariables, type WorkflowGraphEdge } from './workflowGraphCompiler.ts';
import { autoLayoutDag, findFreeNodePosition, WORKFLOW_STARTER_TEMPLATES, type WorkflowPresetTemplate } from './workflowPresets.ts';
import { buildNodeExprCtx, buildStepPreviewPayload, buildUpstreamOutputs } from './workflowStepPayload.ts';
import { alignSelectedNodes, deleteSelectedNodes, duplicateSelectedNodes, toggleLockSelectedNodes } from './workflowBulkOps.ts';
import { humanizeToolTitle } from './humanizeNodeLabels.ts';
import type { WorkflowModelOption } from './workflowTypes.ts';

interface TabItem { id: string; name: string; savedId?: string; nodes: CanvasNode[]; edges: WorkflowGraphEdge[]; }
interface HistorySnap { nodes: CanvasNode[]; edges: WorkflowGraphEdge[]; }

const makeInitialTab = (): TabItem => {
  const tpl = WORKFLOW_STARTER_TEMPLATES[0];
  return { id: `tab-${Date.now()}`, name: tpl.name, nodes: tpl.nodes, edges: tpl.edges };
};

export const WorkflowsPanel: React.FC<{ onClose?: () => void; activeWorkspace?: WorkspaceItem | null }> = ({ onClose, activeWorkspace }) => {
  const [workflows, setWorkflows] = useState<WorkflowTemplate[]>([]);
  const [bots, setBots] = useState<Bot[]>([]);
  const [connectors, setConnectors] = useState<ConnectorView[]>([]);
  const { groups: modelGroups } = useModelCatalog();
  const models: WorkflowModelOption[] = useMemo(() => modelGroups.map((g) => ({ id: g.baseModelId, label: g.displayName, provider: g.providerId })), [modelGroups]);

  const [tabs, setTabs] = useState<TabItem[]>(() => [makeInitialTab()]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0].id);
  const [past, setPast] = useState<HistorySnap[]>([]);
  const [future, setFuture] = useState<HistorySnap[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [logsOpen, setLogsOpen] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiPreview, setAiPreview] = useState<{ added: number; updated: number; removed: number; warnings: string[]; prev: HistorySnap } | null>(null);
  const [insertEdgeId, setInsertEdgeId] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [tool, setTool] = useState<'select' | 'pan'>('select');
  const [spaceDown, setSpaceDown] = useState(false);
  const [varValues, setVarValues] = useState<Record<string, string>>({});
  const [varModalVars, setVarModalVars] = useState<string[] | null>(null);
  const [pendingStepNode, setPendingStepNode] = useState<CanvasNode | null>(null);
  const [lastRunId, setLastRunId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef<{ sx: number; sy: number; px: number; py: number } | null>(null);
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  const { nodes, edges, name } = activeTab;

  const addLog = useCallback((msg: string) => setLogs((prev) => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...prev.slice(0, 39)]), []);
  const closeAllPopovers = useCallback(() => { setPickerOpen(false); setSearchOpen(false); setScheduleOpen(false); setDropdownOpen(false); setTemplatesOpen(false); }, []);
  const updateActive = useCallback((fn: (t: TabItem) => TabItem) => { setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? fn(t) : t))); }, [activeTab.id]);
  const updateNodes = useCallback((fn: (list: CanvasNode[]) => CanvasNode[]) => { updateActive((t) => ({ ...t, nodes: fn(t.nodes) })); }, [updateActive]);
  const commitGraph = useCallback((nextNodes: CanvasNode[], nextEdges: WorkflowGraphEdge[]) => { setPast((p) => [...p.slice(-29), { nodes, edges }]); setFuture([]); updateActive((t) => ({ ...t, nodes: nextNodes, edges: nextEdges })); }, [nodes, edges, updateActive]);

  const undo = useCallback(() => { setPast((p) => { if (!p.length) return p; const snap = p[p.length - 1]; setFuture((f) => [{ nodes, edges }, ...f.slice(0, 29)]); updateActive((t) => ({ ...t, nodes: snap.nodes, edges: snap.edges })); return p.slice(0, -1); }); }, [nodes, edges, updateActive]);
  const redo = useCallback(() => { setFuture((f) => { if (!f.length) return f; const snap = f[0]; setPast((p) => [...p.slice(-29), { nodes, edges }]); updateActive((t) => ({ ...t, nodes: snap.nodes, edges: snap.edges })); return f.slice(1); }); }, [nodes, edges, updateActive]);

  const { connectingFrom, setConnectingFrom, cursorWorld, snapTarget, ports, marqueeBox, startNodeDrag, startMarquee, suppressClickRef } =
    useWorkflowInteractions({ canvasRef, nodes, edges, pan, zoom, activeTabId, selectedIds, selectedEdgeId, commitGraph, updateNodes, undo, redo, closeAllPopovers, setFocusNodeId, setSelectedIds, setSelectedEdgeId, setStatus });

  useEffect(() => {
    listWorkflows().then((list) => {
      setWorkflows(list);
      const match = list.find((w) => w.id === getLastSavedWorkflowId());
      if (!match || !Array.isArray(match.graph?.nodes) || !match.graph.nodes.length) return;
      setTabs((p) => (p.length === 1 && !p[0].savedId ? [{ id: p[0].id, name: match.name, savedId: match.id, nodes: hydrateSavedNodes(match.graph?.nodes), edges: (match.graph?.edges ?? []) as unknown as WorkflowGraphEdge[] }] : p));
    }).catch(() => {});
    fetchAgentsApi().then(setBots).catch(() => {});
    listConnectors().then(setConnectors).catch(() => {});
  }, []);
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) setSpaceDown(true); };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') setSpaceDown(false); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);
  useWorkflowLiveSse({ workflowId: activeTab.savedId, updateNodes, addLog });
  useWorkflowAutoSave({ savedId: activeTab.savedId, name, nodes, edges, onSaved: (wf) => setWorkflows((prev) => prev.map((w) => (w.id === wf.id ? wf : w))) });

  const handleSave = async (): Promise<WorkflowTemplate | null> => {
    const compiled = compileWorkflowGraph(nodes, edges);
    if (!compiled.ok) { setStatus(compiled.error); addLog(`Błąd: ${compiled.error}`); return null; }
    const payload = { name, variables: extractWorkflowVariables(nodes), steps: compiled.steps, graph: { nodes: nodes as unknown as Array<Record<string, unknown>>, edges: edges as unknown as Array<Record<string, unknown>> } };
    const existingMatch = activeTab.savedId ?? workflows.find((w) => w.name.trim() === name.trim())?.id;
    const wf = existingMatch ? await updateWorkflow(existingMatch, payload) : await createWorkflow(payload);
    setWorkflows((prev) => (existingMatch ? prev.map((w) => (w.id === wf.id ? wf : w)) : [wf, ...prev]));
    updateActive((t) => ({ ...t, savedId: wf.id })); setLastSavedWorkflowId(wf.id);
    setStatus('Zapisano'); addLog(`Zapisano "${name}"`); return wf;
  };

  const handleRunStep = async (n: CanvasNode, opts?: { approved?: boolean; overrideVars?: Record<string, string> }) => {
    const stepVars = extractWorkflowVariables([n]);
    const mergedVars = { ...varValues, ...(opts?.overrideVars ?? {}) };
    const missing = stepVars.filter((v) => !mergedVars[v]?.trim());
    if (missing.length > 0 && !opts?.overrideVars) {
      setPendingStepNode(n);
      setVarValues((p) => ({ ...p, ...Object.fromEntries(missing.map((v) => [v, p[v] ?? ''])) }));
      setVarModalVars(missing);
      return;
    }
    updateNodes((list) => list.map((x) => (x.id === n.id ? { ...x, runState: 'running', lastError: undefined } : x)));
    try {
      const res = await previewWorkflowStep(buildStepPreviewPayload(n, nodes, edges, mergedVars, opts?.approved));
      const runState: CanvasNode['runState'] = res.status === 'waiting_approval' ? 'waiting_approval' : res.status === 'filtered' ? 'filtered' : res.ok ? 'completed' : 'failed';
      updateNodes((list) => list.map((x) => (x.id === n.id ? { ...x, runState, lastDurationMs: res.durationMs, lastOutput: res.output, lastJson: res.json, lastError: res.error, lastCostEstimate: res.costEstimate } : x)));
      addLog(`Krok "${n.label}": ${runState} (${res.durationMs ?? 0} ms)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Błąd kroku';
      updateNodes((list) => list.map((x) => (x.id === n.id ? { ...x, runState: 'failed', lastError: msg } : x)));
      addLog(`Krok "${n.label}": ${msg}`);
    }
  };

  const executeRun = async (vars: Record<string, string>) => {
    const wf = await handleSave(); if (!wf) return;
    updateNodes((list) => list.map((x) => ({ ...x, runState: 'idle', lastError: undefined })));
    setIsRunning(true);
    try {
      const wsDefaults: Record<string, string> = {};
      if (activeWorkspace?.defaultDir) wsDefaults.defaultDir = activeWorkspace.defaultDir;
      if (activeWorkspace?.defaultNotebookId) wsDefaults.defaultNotebookId = activeWorkspace.defaultNotebookId;
      if (activeWorkspace?.memoryTag) wsDefaults.memoryTag = activeWorkspace.memoryTag;
      const res = await runWorkflow(wf.id, { ...wsDefaults, ...vars });
      setVarModalVars(null);
      if (res.runId) setLastRunId(res.runId);
      if (res.nodeStates) updateNodes((list) => list.map((n) => { const st = res.nodeStates?.[n.id]; return st ? { ...n, runState: (st.status === 'error' ? 'failed' : st.status) as CanvasNode['runState'], lastDurationMs: st.durationMs, lastOutput: st.output, lastJson: st.json, lastCostEstimate: st.costEstimate, lastError: st.error } : n; }));
      const firstErr = res.status === 'failed' ? Object.values(res.nodeStates ?? {}).find((s) => s.status === 'error')?.error : undefined;
      setStatus(firstErr ? `Błąd: ${firstErr.slice(0, 80)}` : (res.status ?? res.planId ?? 'OK'));
      addLog(firstErr ? `DAG błąd: ${firstErr}` : `Uruchomiono DAG: ${res.status ?? res.planId ?? 'done'}`);
    } catch (err) { const msg = err instanceof Error ? err.message : String(err); setStatus(`Błąd: ${msg.slice(0, 80)}`); addLog(`Błąd uruchomienia DAG: ${msg}`); }
    finally { setIsRunning(false); }
  };
  const handleResume = async () => {
    if (!activeTab.savedId || !lastRunId) return;
    setIsRunning(true);
    try {
      const res = await resumeWorkflowRun(activeTab.savedId, lastRunId, varValues);
      if (res.nodeStates) updateNodes((list) => list.map((n) => { const st = res.nodeStates?.[n.id]; return st ? { ...n, runState: (st.status === 'error' ? 'failed' : st.status) as CanvasNode['runState'], lastDurationMs: st.durationMs, lastOutput: st.output, lastJson: st.json, lastCostEstimate: st.costEstimate, lastError: st.error } : n; }));
      setStatus(res.status ?? 'OK'); addLog(`Wznowiono od błędu: ${res.status ?? 'done'}`);
    } catch (err) { addLog(`Błąd wznawiania: ${err instanceof Error ? err.message : String(err)}`); } finally { setIsRunning(false); }
  };

  const handleAiBuild = async () => {
    if (!aiPrompt.trim()) return;
    setAiBusy(true);
    try {
      const wf = await handleSave(); if (!wf) return;
      const res = await runWorkflowAiBuilder(wf.id, aiPrompt.trim());
      const g = res.workflow?.graph;
      const nextNodes = Array.isArray(g?.nodes) ? (g!.nodes as unknown as CanvasNode[]) : nodes;
      const nextEdges = Array.isArray(g?.edges) ? (g!.edges as unknown as WorkflowGraphEdge[]) : edges;
      setAiPreview({ added: res.addedNodes.length, updated: res.updatedNodes.length, removed: res.removedNodeIds.length, warnings: res.warnings, prev: { nodes, edges } });
      updateActive((t) => ({ ...t, nodes: nextNodes, edges: nextEdges }));
    } catch (err) { addLog(`AI Builder błąd: ${err instanceof Error ? err.message : String(err)}`); }
    finally { setAiBusy(false); }
  };

  const bulkDuplicate = () => { const r = duplicateSelectedNodes(nodes, edges, selectedIds); if (!r.newSelectedIds.length) return; commitGraph(r.nodes, r.edges); setSelectedIds(r.newSelectedIds); };
  const bulkAlign = () => { if (selectedIds.length < 2) return; commitGraph(alignSelectedNodes(nodes, selectedIds), edges); };
  const bulkLock = () => { commitGraph(toggleLockSelectedNodes(nodes, selectedIds), edges); };
  const bulkDelete = () => { const r = deleteSelectedNodes(nodes, edges, selectedIds); if (!r.deletedCount) return; commitGraph(r.nodes, r.edges); setSelectedIds(r.remainingSelectedIds); };

  const fitView = () => {
    if (!nodes.length || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const minX = Math.min(...nodes.map((n) => n.x)); const minY = Math.min(...nodes.map((n) => n.y));
    const maxX = Math.max(...nodes.map((n) => n.x + 288)); const maxY = Math.max(...nodes.map((n) => n.y + 230));
    const nz = Math.min(1.2, Math.max(0.3, Math.min((rect.width - 80) / Math.max(1, maxX - minX), (rect.height - 120) / Math.max(1, maxY - minY))));
    setZoom(Number(nz.toFixed(2)));
    setPan({ x: (rect.width - (maxX - minX) * nz) / 2 - minX * nz, y: (rect.height - (maxY - minY) * nz) / 2 - minY * nz });
  };

  const focusNode = focusNodeId ? nodes.find((n) => n.id === focusNodeId) ?? null : null;
  const openTab = (tab: TabItem) => { setTabs((p) => [...p, tab]); setActiveTabId(tab.id); setSelectedIds([]); closeAllPopovers(); };
  const panMode = tool === 'pan' || spaceDown;

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#0A0A0C] font-sans text-zinc-100 antialiased">
      <WorkflowsTopBar
        onClose={onClose} workflows={workflows} name={name} savedId={activeTab.savedId} isRunning={isRunning}
        canUndo={past.length > 0} canRedo={future.length > 0} dropdownOpen={dropdownOpen} templatesOpen={templatesOpen} aiOpen={aiOpen}
        onNameChange={(v) => updateActive((t) => ({ ...t, name: v }))} onToggleDropdown={() => setDropdownOpen((v) => !v)} onToggleTemplates={() => setTemplatesOpen((v) => !v)}
        onToggleAi={() => setAiOpen((v) => !v)} onToggleSchedule={() => setScheduleOpen((v) => !v)} onToggleHistory={() => setHistoryOpen(true)}
        onUndo={undo} onRedo={redo}
        onLoadWorkflow={(wf) => { setLastSavedWorkflowId(wf.id); openTab({ id: `tab-${Date.now().toString(36)}`, name: wf.name, savedId: wf.id, nodes: hydrateSavedNodes(wf.graph?.nodes), edges: (wf.graph?.edges ?? []) as unknown as WorkflowGraphEdge[] }); }}
        onOpenTemplate={(tpl: WorkflowPresetTemplate) => openTab({ id: `tab-${Date.now().toString(36)}`, name: tpl.name, nodes: tpl.nodes.map((n) => ({ ...n })), edges: tpl.edges.map((e) => ({ ...e })) })}
        onDuplicate={() => openTab({ id: `tab-${Date.now().toString(36)}`, name: `${name} (kopia)`, nodes: nodes.map((n) => ({ ...n })), edges: edges.map((e) => ({ ...e })) })}
        onDelete={() => { const id = activeTab.savedId; if (!id) return; void deleteWorkflow(id).then(() => { setWorkflows((p) => p.filter((w) => w.id !== id)); setLastSavedWorkflowId(''); updateActive((t) => ({ ...t, savedId: undefined })); }).catch(() => {}); }}
        onSave={() => { void handleSave(); }}
        canResume={Boolean(activeTab.savedId && lastRunId && nodes.some((n) => n.runState === 'failed'))}
        onResume={() => { void handleResume(); }}
        selectedCount={selectedIds.length}
        onBulkDelete={bulkDelete}
        onRun={() => { const vars = extractWorkflowVariables(nodes); if (vars.length) { setVarValues((p) => Object.fromEntries(vars.map((v) => [v, p[v] ?? '']))); setVarModalVars(vars); } else { void executeRun({}); } }}
      />
      <WorkflowTabsBar tabs={tabs} activeTabId={activeTabId} onSelect={(id) => { setActiveTabId(id); setSelectedIds([]); }} onClose={(id) => setTabs((p) => { const n = p.filter((t) => t.id !== id); if (id === activeTabId && n.length > 0) setActiveTabId(n[n.length - 1].id); return n; })} />
      {aiPreview && (
        <WorkflowChangePreview
          addedCount={aiPreview.added} updatedCount={aiPreview.updated} removedCount={aiPreview.removed} warnings={aiPreview.warnings}
          onAccept={() => setAiPreview(null)} onReject={() => { updateActive((t) => ({ ...t, nodes: aiPreview.prev.nodes, edges: aiPreview.prev.edges })); setAiPreview(null); }}
        />
      )}
      <div
        ref={canvasRef}
        className={`relative flex-1 overflow-hidden touch-none ${panMode ? 'cursor-grab active:cursor-grabbing' : ''}`}
        style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px)', backgroundSize: `${22 * zoom}px ${22 * zoom}px`, backgroundPosition: `${pan.x}px ${pan.y}px` }}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) { e.preventDefault(); const r = canvasRef.current?.getBoundingClientRect(); if (!r) return; const mx = e.clientX - r.left; const my = e.clientY - r.top; const nz = Math.min(2, Math.max(0.25, zoom * (e.deltaY < 0 ? 1.08 : 0.92))); setPan({ x: mx - ((mx - pan.x) / zoom) * nz, y: my - ((my - pan.y) / zoom) * nz }); setZoom(Number(nz.toFixed(2))); }
          else setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
        }}
        onPointerDown={(e) => {
          if (e.button === 1 || (panMode && e.button === 0)) panRef.current = { sx: e.clientX, sy: e.clientY, px: pan.x, py: pan.y };
          else if (e.target === e.currentTarget && e.button === 0 && !panMode) startMarquee(e);
        }}
        onPointerMove={(e) => { if (panRef.current) setPan({ x: panRef.current.px + (e.clientX - panRef.current.sx), y: panRef.current.py + (e.clientY - panRef.current.sy) }); }}
        onPointerUp={() => { panRef.current = null; }}
        onClick={() => { if (suppressClickRef.current) { suppressClickRef.current = false; return; } setSelectedIds([]); setSelectedEdgeId(null); closeAllPopovers(); }}
      >
        <div style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: '0 0' }} className="absolute inset-0">
          <WorkflowEdgesLayer nodes={nodes} edges={edges} ports={ports} selectedEdgeId={selectedEdgeId} connectingFrom={connectingFrom} cursorWorld={cursorWorld} snapTarget={snapTarget} onSelectEdge={(id) => { setSelectedEdgeId(id); setSelectedIds([]); closeAllPopovers(); }} onDeleteEdge={(id) => { commitGraph(nodes, edges.filter((ed) => ed.id !== id)); setSelectedEdgeId(null); }} onInsertOnEdge={(id) => { setInsertEdgeId(id); closeAllPopovers(); }} />
          {nodes.map((n) => (
            <WorkflowNodeCard
              key={n.id} node={n} selected={selectedIds.includes(n.id)} zoom={zoom} exprCtx={buildNodeExprCtx(n.id, nodes, edges, varValues)}
              bots={bots} models={models} connectors={connectors} snapTargetPort={snapTarget} connectingDirection={connectingFrom?.direction ?? null}
              onSelect={(selOpts) => {
                if (selOpts?.shiftKey) setSelectedIds((p) => (p.includes(n.id) ? p.filter((id) => id !== n.id) : [...p, n.id]));
                else setSelectedIds((p) => (p.includes(n.id) && p.length > 1 ? p : [n.id]));
                setSelectedEdgeId(null); closeAllPopovers();
              }}
              onChange={(patch) => updateNodes((list) => list.map((x) => (x.id === n.id ? applyNodePatch(x, patch) : x)))}
              onDelete={() => { if (!n.locked) { commitGraph(nodes.filter((x) => x.id !== n.id), edges.filter((ed) => ed.from !== n.id && ed.to !== n.id)); setSelectedIds((p) => p.filter((id) => id !== n.id)); } }}
              onRunStep={(opts) => { void handleRunStep(n, opts); }}
              onTestTool={(ref) => { void handleRunStep(ref.kind === 'connector' ? { ...n, id: `${n.id}-test`, kind: 'connector', label: `${ref.id}:${ref.toolNames?.[0] ?? 'tool'}`, connectorId: ref.id, toolName: ref.toolNames?.[0] } : { ...n, id: `${n.id}-test`, kind: ref.id, label: `Test ${ref.id}` }); }}
              onOpenFocus={() => setFocusNodeId(n.id)} onStartDrag={(e) => startNodeDrag(n, e)} onPortPointerDown={(_e, portId, dir) => setConnectingFrom({ nodeId: n.id, portId, direction: dir })}
            />
          ))}
        </div>
        {marqueeBox && <div style={{ left: marqueeBox.left, top: marqueeBox.top, width: marqueeBox.width, height: marqueeBox.height }} className="pointer-events-none absolute z-30 rounded-md border border-blue-400/80 bg-blue-500/15" />}
        {aiOpen && <WorkflowAiBar value={aiPrompt} busy={aiBusy} onChange={setAiPrompt} onSubmit={() => { void handleAiBuild(); }} onClose={() => setAiOpen(false)} />}
        {insertEdgeId && <WorkflowEdgeInsertModal edgeId={insertEdgeId} nodes={nodes} edges={edges} onClose={() => setInsertEdgeId(null)} onInsert={(nn, ne, id) => { commitGraph(nn, ne); setSelectedIds([id]); setSelectedEdgeId(null); setInsertEdgeId(null); }} />}
        <SelectionBulkBar count={selectedIds.length} onDuplicate={bulkDuplicate} onAlign={bulkAlign} onLockToggle={bulkLock} onDelete={bulkDelete} />
        <WorkflowsDock
          zoom={zoom} tool={tool} logsOpen={logsOpen} logs={logs} validation={compileWorkflowGraph(nodes, edges)} status={status} name={name}
          searchOpen={searchOpen} searchQuery={searchQuery} filteredNodes={searchQuery.trim() ? nodes.filter((n) => n.label.toLowerCase().includes(searchQuery.toLowerCase())) : []}
          pickerOpen={pickerOpen} scheduleOpen={scheduleOpen} onZoomChange={setZoom} onFitView={fitView} onAutoLayout={() => commitGraph(autoLayoutDag(nodes, edges), edges)}
          onToolChange={setTool} onToggleSearch={() => setSearchOpen((v) => !v)} onTogglePicker={() => setPickerOpen((v) => !v)} onToggleLogs={() => setLogsOpen((v) => !v)}
          onSearchQueryChange={setSearchQuery} onJumpToNode={(n) => { setSelectedIds([n.id]); setPan({ x: 320 - n.x * zoom, y: 200 - n.y * zoom }); setSearchOpen(false); }}
          onPickNode={(kind, label, extra) => { const id = `n-${Date.now().toString(36)}`; const pos = findFreeNodePosition(nodes, pan, zoom, canvasRef.current); commitGraph([...nodes, { id, kind, label: extra?.toolName ? humanizeToolTitle(extra.toolName).title : label, x: pos.x, y: pos.y, ...(extra ?? {}) }], edges); setSelectedIds([id]); }}
          onPickMany={(items) => { const base = findFreeNodePosition(nodes, pan, zoom, canvasRef.current); const added: CanvasNode[] = items.map((it, i) => ({ id: `n-${Date.now().toString(36)}-${i}`, kind: it.kind, label: it.extra?.toolName ? humanizeToolTitle(it.extra.toolName).title : it.label, x: base.x + i * 330, y: base.y, ...(it.extra ?? {}) })); commitGraph([...nodes, ...added], edges); setSelectedIds(added.map((a) => a.id)); }}
          onClosePicker={() => setPickerOpen(false)}
        />
        {varModalVars && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setVarModalVars(null)}>
            <div className="w-80 rounded-2xl border border-white/15 bg-zinc-950 p-4 text-xs shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <h4 className="mb-2 text-sm font-semibold">Zmienne przepływu</h4>
              <div className="flex flex-col gap-2">{varModalVars.map((v) => <label key={v} className="flex flex-col gap-1"><span className="text-[11px] text-zinc-400">{`{{${v}}}`}</span><input value={varValues[v] ?? ''} onChange={(e) => setVarValues((p) => ({ ...p, [v]: e.target.value }))} className="rounded-lg border border-white/10 bg-zinc-900 px-2.5 py-1.5" /></label>)}</div>
              <div className="mt-3 flex justify-end gap-2"><button type="button" onClick={() => { setVarModalVars(null); setPendingStepNode(null); }} className="rounded-lg bg-white/10 px-3 py-1.5 cursor-pointer">Anuluj</button><button type="button" onClick={() => { const step = pendingStepNode; setPendingStepNode(null); setVarModalVars(null); if (step) void handleRunStep(step, { overrideVars: varValues }); else void executeRun(varValues); }} className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white cursor-pointer">Start</button></div>
            </div>
          </div>
        )}
      </div>
      {focusNode && <WorkflowNodeFocusModal node={focusNode} upstreamNodes={buildUpstreamOutputs(focusNode.id, nodes, edges).upstreamNodes} exprCtx={buildNodeExprCtx(focusNode.id, nodes, edges, varValues)} bots={bots} models={models} connectors={connectors} onChange={(patch) => updateNodes((list) => list.map((x) => (x.id === focusNode.id ? applyNodePatch(x, patch) : x)))} onRunStep={(target, opts) => { void handleRunStep(target ?? focusNode, opts); }} onClose={() => setFocusNodeId(null)} />}
      <WorkflowRevisionsDrawer isOpen={historyOpen} workflowId={activeTab.savedId} onClose={() => setHistoryOpen(false)} onRestored={(wf) => { commitGraph((wf.nodes as unknown as CanvasNode[]) ?? [], ((wf.connections ?? wf.edges ?? []) as unknown as WorkflowGraphEdge[])); addLog('Przywrócono wersję z historii'); }} />
    </div>
  );
};
