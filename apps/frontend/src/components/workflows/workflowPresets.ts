import type { CanvasNode } from './WorkflowNodeCard.tsx';
import type { WorkflowGraphEdge } from './workflowGraphCompiler.ts';

export interface WorkflowPresetTemplate {
  id: string;
  name: string;
  description: string;
  nodes: CanvasNode[];
  edges: WorkflowGraphEdge[];
}

export const WORKFLOW_STARTER_TEMPLATES: WorkflowPresetTemplate[] = [
  {
    id: 'research-pdf-quiz',
    name: 'Research → PDF → Quiz',
    description: 'Zbadaj temat, wygeneruj raport PDF i utwórz quiz.',
    nodes: [
      { id: 't1', kind: 'trigger', label: 'Wyzwalacz (Ręczny)', x: 60, y: 170, prompt: 'Temat: {{topic}}' },
      {
        id: 't2', kind: 'agent', label: 'Agent Research', x: 420, y: 170,
        prompt: 'Przeprowadź research na temat {{topic}}.',
        agentId: 'atlas-researcher',
        model: 'gemini-4-hydrogen',
        provider: 'gemini',
        memoryMode: 'shared_memory',
        attachedTools: [{ kind: 'builtin', id: 'web_search' }],
      },
      { id: 't3', kind: 'document', label: 'Dokument PDF', x: 790, y: 60, prompt: 'Utwórz raport PDF z wynikami dla {{topic}}.' },
      { id: 't4', kind: 'quiz', label: 'Quiz / Fiszki', x: 790, y: 340, prompt: 'Utwórz quiz 5 pytań na temat {{topic}}.' },
      { id: 't5', kind: 'output', label: 'Wyjście (Vault)', x: 1160, y: 170, prompt: 'Zapisz artefakty w Media Vault.' },
    ],
    edges: [
      { id: 'te1', from: 't1', to: 't2' },
      { id: 'te2', from: 't2', to: 't3' },
      { id: 'te3', from: 't2', to: 't4' },
      { id: 'te4', from: 't3', to: 't5' },
      { id: 'te5', from: 't4', to: 't5' },
    ],
  },
  {
    id: 'morning-briefing',
    name: 'Poranny Briefing (Harmonogram)',
    description: 'Codzienny skrót newsów i zadań na 08:00.',
    nodes: [
      { id: 'b1', kind: 'trigger', label: 'Cron 08:00', x: 80, y: 180, prompt: 'Uruchamiaj codziennie o 08:00' },
      { id: 'b2', kind: 'llm', label: 'Synteza LLM', x: 380, y: 180, prompt: 'Zbierz najważniejsze newsy o {{topic}}.' },
      { id: 'b3', kind: 'output', label: 'Powiadomienie', x: 680, y: 180, prompt: 'Wyślij briefing do użytkownika.' },
    ],
    edges: [
      { id: 'be1', from: 'b1', to: 'b2' },
      { id: 'be2', from: 'b2', to: 'b3' },
    ],
  },
  {
    id: 'image-video-gflow',
    name: 'Rolka + Opt-in B-roll',
    description: 'Wygeneruj obraz i animację wideo z promptu.',
    nodes: [
      { id: 'g1', kind: 'prompt', label: 'Prompt kreatywny', x: 80, y: 180, prompt: 'Nowoczesna scena: {{topic}}' },
      { id: 'g2', kind: 'image', label: 'Obraz (Nano Banana)', x: 370, y: 180, prompt: 'Wygeneruj klatkę kluczową dla {{topic}}' },
      { id: 'g3', kind: 'video', label: 'Wideo (Flow)', x: 660, y: 180, prompt: 'Animuj obraz z płynnym ruchem kamery.' },
      { id: 'g4', kind: 'output', label: 'Wyjście (Vault)', x: 950, y: 180, prompt: 'Zapisz w Media Vault.' },
    ],
    edges: [
      { id: 'ge1', from: 'g1', to: 'g2' },
      { id: 'ge2', from: 'g2', to: 'g3' },
      { id: 'ge3', from: 'g3', to: 'g4' },
    ],
  },
  {
    id: 'dev-supervisor-agy',
    name: 'Dev Supervisor (agy)',
    description: 'Przeanalizuj repo, wykonaj zmianę i zweryfikuj testami.',
    nodes: [
      { id: 'd1', kind: 'trigger', label: 'Zadanie dev', x: 80, y: 180, prompt: 'Cel: {{topic}}' },
      { id: 'd2', kind: 'agent', label: 'Planner', x: 370, y: 180, prompt: 'Zaplanuj minimalne zmiany dla {{topic}}.' },
      { id: 'd3', kind: 'condition', label: 'Testy OK?', x: 660, y: 180, prompt: 'Sprawdź wynik testów i typecheck.' },
      { id: 'd4', kind: 'output', label: 'Podsumowanie PR', x: 950, y: 180, prompt: 'Zwróć diff i wynik testów.' },
    ],
    edges: [
      { id: 'de1', from: 'd1', to: 'd2' },
      { id: 'de2', from: 'd2', to: 'd3' },
      { id: 'de3', from: 'd3', to: 'd4' },
    ],
  },
];

export function estimateNodeHeight(node: CanvasNode): number {
  if (node.kind === 'agent') return 380;
  if (node.kind === 'flow_video' || node.kind === 'video') return 290;
  const isMcp =
    node.kind === 'connector' ||
    node.kind === 'tool' ||
    node.kind === 'mcp_tool' ||
    node.kind.startsWith('notebooklm_');
  if (isMcp) {
    const props = (node.inputSchema?.properties ?? {}) as Record<string, unknown>;
    return Object.keys(props).length === 0 ? 145 : 300;
  }
  if (node.kind === 'delay_wait' || node.kind === 'approval') return 155;
  return 230;
}

export function autoLayoutDag(nodes: CanvasNode[], edges: WorkflowGraphEdge[]): CanvasNode[] {
  const COL_STEP = 360;
  const ROW_GAP = 44;
  const MAX_UNCONNECTED_PER_COL = 4;

  const depth = new Map<string, number>();
  nodes.forEach((n) => depth.set(n.id, 0));
  for (let pass = 0; pass < nodes.length; pass++) {
    for (const e of edges) {
      const dFrom = depth.get(e.from) ?? 0;
      const dTo = depth.get(e.to) ?? 0;
      if (dFrom + 1 > dTo) depth.set(e.to, dFrom + 1);
    }
  }

  const layers = new Map<number, CanvasNode[]>();
  for (const n of nodes) {
    const d = depth.get(n.id) ?? 0;
    const arr = layers.get(d) ?? [];
    arr.push(n);
    layers.set(d, arr);
  }

  const result = new Map<string, CanvasNode>();
  let colOffset = 0;
  const sortedLayerKeys = [...layers.keys()].sort((a, b) => a - b);

  for (const layerIdx of sortedLayerKeys) {
    const list = layers.get(layerIdx) ?? [];
    const wrapIntoGrid = sortedLayerKeys.length === 1 && list.length > MAX_UNCONNECTED_PER_COL;
    if (wrapIntoGrid) {
      for (let i = 0; i < list.length; i += MAX_UNCONNECTED_PER_COL) {
        const chunk = list.slice(i, i + MAX_UNCONNECTED_PER_COL);
        let curY = 100;
        for (const n of chunk) {
          result.set(n.id, { ...n, x: 80 + colOffset * COL_STEP, y: curY });
          curY += estimateNodeHeight(n) + ROW_GAP;
        }
        colOffset += 1;
      }
    } else {
      let curY = 100;
      for (const n of list) {
        result.set(n.id, { ...n, x: 80 + colOffset * COL_STEP, y: curY });
        curY += estimateNodeHeight(n) + ROW_GAP;
      }
      colOffset += 1;
    }
  }
  return nodes.map((n) => result.get(n.id) ?? n);
}

export function findFreeNodePosition(
  nodes: CanvasNode[], pan: { x: number; y: number }, zoom: number, canvasEl: HTMLDivElement | null,
): { x: number; y: number } {
  const rect = canvasEl?.getBoundingClientRect();
  const baseX = Math.round(((rect?.width ?? 900) / 2 - pan.x) / zoom - 142);
  const baseY = Math.round(((rect?.height ?? 600) / 2 - pan.y) / zoom - 110);
  const collides = (x: number, y: number) => nodes.some((n) => Math.abs(n.x - x) < 330 && Math.abs(n.y - y) < 260);
  if (!collides(baseX, baseY)) return { x: Math.max(40, baseX), y: Math.max(60, baseY) };
  for (let ring = 1; ring <= 8; ring++) {
    for (const c of [
      { x: baseX + ring * 340, y: baseY },
      { x: baseX, y: baseY + ring * 260 },
      { x: baseX + ring * 340, y: baseY + ring * 260 },
    ]) {
      if (!collides(c.x, c.y)) return { x: Math.max(40, c.x), y: Math.max(60, c.y) };
    }
  }
  return { x: Math.max(40, baseX + 340), y: Math.max(60, baseY + 260) };
}
