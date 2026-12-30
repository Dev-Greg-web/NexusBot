import type { DatabaseSync } from 'node:sqlite';
import { ConnectorRepository } from '../connectors/connectorRepo.ts';
import {
  GEMINI_NOTEBOOK_CLI_FALLBACK_TOOLS,
  GOOGLE_FLOW_FALLBACK_TOOLS,
  GOOGLE_NOTEBOOK_OFFICIAL_TOOLS,
} from '../connectors/seedMcpConnectors.ts';

export type NodeCatalogCategory =
  | 'core'
  | 'ai'
  | 'google_flow'
  | 'notebooklm_official'
  | 'notebooklm_cli'
  | 'connectors_other';

export interface WorkflowNodeCatalogEntry {
  id: string;
  kind: string;
  category: NodeCatalogCategory;
  subcategory?: string;
  label: string;
  description: string;
  connectorId?: string;
  toolName?: string;
  inputSchema: Record<string, unknown>;
  costBadge?: string;
  requiresApproval?: boolean;
  mutating?: boolean;
}

const CORE_NODES: WorkflowNodeCatalogEntry[] = [
  { id: 'core:trigger', kind: 'trigger', category: 'core', label: 'Wyzwalacz (Trigger)', description: 'Ręczny, harmonogram (cron), obserwacja folderu lub webhook.', inputSchema: { type: 'object', properties: { mode: { type: 'string', enum: ['manual', 'schedule', 'file_watch', 'webhook'] }, cronExpr: { type: 'string' }, watchPath: { type: 'string' } } } },
  { id: 'core:condition', kind: 'condition', category: 'core', label: 'Warunek (Tak/Nie)', description: 'Rozgałęzienie deterministyczne lub LLM Judge.', inputSchema: { type: 'object', properties: { mode: { type: 'string', enum: ['deterministic', 'llm_judge'] }, expression: { type: 'string' }, prompt: { type: 'string' } } } },
  { id: 'core:prompt', kind: 'prompt', category: 'core', label: 'Prompt', description: 'Szablon promptu z obsługą zmiennych {{input}}.', inputSchema: { type: 'object', properties: { template: { type: 'string' }, injectSharedMemory: { type: 'boolean' } } } },
  { id: 'core:approval', kind: 'approval', category: 'core', label: 'Zatwierdzenie (Approval)', description: 'Pauzuje workflow i prosi użytkownika o akceptację.', inputSchema: { type: 'object', properties: { policy: { type: 'string', enum: ['always', 'cost_above_threshold', 'mutating_only'] }, costThreshold: { type: 'number' } } } },
  { id: 'core:asset', kind: 'asset', category: 'core', label: 'Zasób (Asset)', description: 'Plik lokalny lub element z Media Vault.', inputSchema: { type: 'object', properties: { sourceType: { type: 'string', enum: ['local_file', 'media_vault'] }, path: { type: 'string' } } } },
  { id: 'core:output', kind: 'output', category: 'core', label: 'Wyjście (Output)', description: 'Zapis pliku, powiadomienie lub otwarcie w Canvasie.', inputSchema: { type: 'object', properties: { target: { type: 'string', enum: ['notification', 'save_file', 'open_canvas'] }, destinationPath: { type: 'string' } } } },
  { id: 'core:code_runner', kind: 'code_runner', category: 'core', label: 'Code Runner', description: 'Izolowane uruchamianie Python/JS.', inputSchema: { type: 'object', properties: { language: { type: 'string', enum: ['python', 'javascript'] }, code: { type: 'string' } } } },
  { id: 'core:http_request', kind: 'http_request', category: 'core', label: 'HTTP Request', description: 'Bezpieczne żądanie HTTP (GET/POST/PUT/PATCH/DELETE) chronione przez ssrfGuard.', inputSchema: { type: 'object', required: ['url'], properties: { method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], default: 'GET' }, url: { type: 'string' }, headersJson: { type: 'string' }, bodyJson: { type: 'string' }, timeoutMs: { type: 'number', default: 15000 } } }, costBadge: '0 zł' },
  { id: 'core:switch_router', kind: 'switch_router', category: 'core', label: 'Router / Switch', description: 'Wielogałęziowe rozgałęzienie po wartości pola lub wyrażeniu (+ Default).', inputSchema: { type: 'object', properties: { expression: { type: 'string' }, rules: { type: 'array' } } }, costBadge: '0 zł' },
  { id: 'core:loop_iterator', kind: 'loop_iterator', category: 'core', label: 'Iterator / Pętla', description: 'Rozbija tablicę JSON lub linie tekstu (limit maxIterations=25).', inputSchema: { type: 'object', properties: { separator: { type: 'string', default: '\\n' }, maxIterations: { type: 'number', default: 25 } } }, costBadge: '0 zł' },
  { id: 'core:merge_aggregator', kind: 'merge_aggregator', category: 'core', label: 'Merge / Agregator', description: 'Scala wyniki z kilku wejść (concat_text / json_array / markdown_sections).', inputSchema: { type: 'object', properties: { mode: { type: 'string', enum: ['concat_text', 'json_array', 'markdown_sections'], default: 'concat_text' }, separator: { type: 'string', default: '\\n\\n' } } }, costBadge: '0 zł' },
  { id: 'core:delay_wait', kind: 'delay_wait', category: 'core', label: 'Opóźnienie / Wait', description: 'Wstrzymuje wykonanie na zadany czas (respektuje AbortSignal i Emergency Stop).', inputSchema: { type: 'object', properties: { duration: { type: 'number', default: 5 }, unit: { type: 'string', enum: ['seconds', 'minutes'], default: 'seconds' } } }, costBadge: '0 zł' },
  { id: 'core:transform_set', kind: 'transform_set', category: 'core', label: 'Transform / Set', description: 'Deterministyczne mapowanie danych: szablon {{input}}, ścieżka JSON lub regex replace.', inputSchema: { type: 'object', properties: { mode: { type: 'string', enum: ['template', 'json_path', 'regex_replace'], default: 'template' }, template: { type: 'string' }, jsonPath: { type: 'string' }, pattern: { type: 'string' }, replacement: { type: 'string' } } }, costBadge: '0 zł' },
  { id: 'core:filter_gate', kind: 'filter_gate', category: 'core', label: 'Filtr', description: 'Przepuszcza dane dalej tylko gdy spełniony warunek (contains/equals/not_empty/regex/gt/lt).', inputSchema: { type: 'object', properties: { operator: { type: 'string', enum: ['contains', 'equals', 'not_empty', 'regex', 'gt', 'lt'], default: 'not_empty' }, field: { type: 'string' }, value: { type: 'string' } } }, costBadge: '0 zł' },
];

const AI_NODES: WorkflowNodeCatalogEntry[] = [
  { id: 'ai:agent', kind: 'agent', category: 'ai', label: 'Agent (wybór bota)', description: 'Uruchamia wybranego bota z rejestru agentów.', inputSchema: { type: 'object', properties: { botId: { type: 'string' }, modelOverride: { type: 'string' }, effort: { type: 'string', enum: ['minimal', 'low', 'medium', 'high', 'auto'] } } } },
  { id: 'ai:llm', kind: 'llm', category: 'ai', label: 'LLM', description: 'Bezpośrednie wywołanie modelu (Gemini / OpenRouter / Antigravity).', inputSchema: { type: 'object', properties: { provider: { type: 'string', enum: ['auto', 'gemini', 'openrouter', 'antigravity'] }, modelId: { type: 'string' }, systemPrompt: { type: 'string' }, temperature: { type: 'number' }, maxTokens: { type: 'number' } } } },
  { id: 'ai:document', kind: 'document', category: 'ai', label: 'Dokument PDF / DOCX / XLSX', description: 'Generuje dokument PDF, DOCX lub arkusz XLSX na podstawie danych wejściowych.', inputSchema: { type: 'object', properties: { docFormat: { type: 'string', enum: ['pdf', 'docx', 'xlsx'], default: 'pdf' }, docTheme: { type: 'string' }, prompt: { type: 'string' } } } },
  { id: 'ai:quiz', kind: 'quiz', category: 'ai', label: 'Quiz / Fiszki', description: 'Tworzy quiz wiedzy lub talię fiszek SM-2 z materiału wejściowego.', inputSchema: { type: 'object', properties: { quizType: { type: 'string', enum: ['quiz', 'flashcards'], default: 'quiz' }, quizCount: { type: 'number', default: 5 }, quizDifficulty: { type: 'string', enum: ['easy', 'medium', 'hard'], default: 'medium' }, prompt: { type: 'string' } } } },
];

const SUBCATEGORY_BY_CLI_TOOL = new Map<string, string>(
  GEMINI_NOTEBOOK_CLI_FALLBACK_TOOLS.map((t) => [t.name, t.subcategory]),
);

export function buildWorkflowNodeCatalog(db: DatabaseSync): {
  categories: Record<NodeCatalogCategory, WorkflowNodeCatalogEntry[]>;
  all: WorkflowNodeCatalogEntry[];
} {
  const repo = new ConnectorRepository(db);
  const connectors = repo.list();
  const byId = new Map(connectors.map((c) => [c.id, c]));

  // Google Flow (always 6 dedicated nodes)
  const flowConn = byId.get('google-flow');
  const flowDiscovered = flowConn?.tools?.length ? flowConn.tools : GOOGLE_FLOW_FALLBACK_TOOLS;
  const flowMerged = new Map(GOOGLE_FLOW_FALLBACK_TOOLS.map((t) => [t.name, t]));
  for (const t of flowDiscovered) flowMerged.set(t.name, t);
  const google_flow: WorkflowNodeCatalogEntry[] = [...flowMerged.values()].map((t) => ({
    id: `mcp:google-flow:${t.name}`,
    kind: t.name === 'flow_generate_image' ? 'flow_image' : t.name === 'flow_generate_video' ? 'flow_video' : 'mcp_tool',
    category: 'google_flow',
    label: t.name,
    description: t.description ?? `Narzędzie Google Flow: ${t.name}`,
    connectorId: 'google-flow',
    toolName: t.name,
    inputSchema: t.inputSchema ?? { type: 'object', properties: {} },
    costBadge: t.name === 'flow_generate_video' ? 'Płatne kr.' : '0 zł Flow',
    requiresApproval: t.name === 'flow_generate_video',
    mutating: t.name.includes('generate'),
  }));

  // Google Official NotebookLM MCP (always 8 dedicated nodes)
  const officialConn = byId.get('google-notebook-official');
  const officialMerged = new Map(GOOGLE_NOTEBOOK_OFFICIAL_TOOLS.map((t) => [t.name, t]));
  for (const t of officialConn?.tools ?? []) officialMerged.set(t.name, t);
  const notebooklm_official: WorkflowNodeCatalogEntry[] = [...officialMerged.values()].map((t) => ({
    id: `mcp:google-notebook-official:${t.name}`,
    kind: 'mcp_tool',
    category: 'notebooklm_official',
    label: t.name,
    description: t.description ?? `Official NotebookLM: ${t.name}`,
    connectorId: 'google-notebook-official',
    toolName: t.name,
    inputSchema: t.inputSchema ?? { type: 'object', properties: {} },
    costBadge: 'Official',
    mutating: !t.name.startsWith('get_') && !t.name.startsWith('list_'),
  }));

  // NotebookLM MCP CLI (ALL discovered tools — zero hardcoded limit!)
  const cliConn = byId.get('gemini-notebook-mcp');
  const cliMerged = new Map(
    GEMINI_NOTEBOOK_CLI_FALLBACK_TOOLS.map((t) => [t.name, { name: t.name, description: t.description, inputSchema: t.inputSchema }]),
  );
  for (const t of cliConn?.tools ?? []) {
    cliMerged.set(t.name, { name: t.name, description: t.description ?? undefined, inputSchema: t.inputSchema ?? undefined });
  }
  const notebooklm_cli: WorkflowNodeCatalogEntry[] = [...cliMerged.values()].map((t) => ({
    id: `mcp:gemini-notebook-mcp:${t.name}`,
    kind: 'mcp_tool',
    category: 'notebooklm_cli',
    subcategory: SUBCATEGORY_BY_CLI_TOOL.get(t.name) ?? 'Other CLI Tools',
    label: t.name,
    description: t.description ?? `NotebookLM CLI: ${t.name}`,
    connectorId: 'gemini-notebook-mcp',
    toolName: t.name,
    inputSchema: t.inputSchema ?? { type: 'object', properties: {} },
    costBadge: 'MCP Isolated',
    requiresApproval: true,
    mutating: !t.name.includes('list') && !t.name.includes('get') && !t.name.includes('status') && !t.name.includes('describe'),
  }));

  // Other enabled MCP/REST connectors
  const connectors_other: WorkflowNodeCatalogEntry[] = [];
  for (const conn of connectors) {
    if (!conn.enabled) continue;
    if (conn.id === 'google-flow' || conn.id === 'google-notebook-official' || conn.id === 'gemini-notebook-mcp') continue;
    for (const t of conn.tools ?? []) {
      connectors_other.push({
        id: `mcp:${conn.id}:${t.name}`,
        kind: 'mcp_tool',
        category: 'connectors_other',
        subcategory: conn.name,
        label: `${conn.name}: ${t.name}`,
        description: t.description ?? `MCP tool ${t.name}`,
        connectorId: conn.id,
        toolName: t.name,
        inputSchema: t.inputSchema ?? { type: 'object', properties: {} },
        requiresApproval: conn.requireApproval,
      });
    }
  }

  const categories: Record<NodeCatalogCategory, WorkflowNodeCatalogEntry[]> = {
    core: CORE_NODES,
    ai: AI_NODES,
    google_flow,
    notebooklm_official,
    notebooklm_cli,
    connectors_other,
  };

  return {
    categories,
    all: [...CORE_NODES, ...AI_NODES, ...google_flow, ...notebooklm_official, ...notebooklm_cli, ...connectors_other],
  };
}
