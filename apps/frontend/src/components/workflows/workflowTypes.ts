export interface AttachedToolRef {
  kind: 'connector' | 'builtin';
  id: string;
  toolNames?: string[];
  disabled?: boolean;
}

export interface CanvasNode {
  id: string;
  kind: string;
  label: string;
  x: number;
  y: number;
  prompt?: string;
  systemPrompt?: string;
  agentId?: string;
  aspect?: string;
  connectorId?: string;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  inputSchema?: Record<string, unknown>;
  runState?: 'idle' | 'running' | 'completed' | 'failed' | 'waiting_approval' | 'filtered' | 'skipped';
  lastDurationMs?: number;
  lastOutput?: unknown;
  lastJson?: unknown;
  lastError?: string;
  lastCostEstimate?: number;
  locked?: boolean;
  model?: string;
  provider?: string;
  resolution?: string;
  durationSec?: number;
  notebookId?: string;
  audioFormat?: 'deep_dive' | 'brief';
  sourceValue?: string;
  effort?: string;
  temperature?: number;
  maxTokens?: number;
  outputFormat?: 'text' | 'json';
  memoryMode?: 'none' | 'shared_memory' | 'private_memory' | 'workflow_buffer';
  attachedTools?: AttachedToolRef[];
  subNodeOffsets?: Record<string, { dx: number; dy: number }>;
  outputSchemaJson?: string;
  triggerMode?: 'manual' | 'schedule' | 'file_watch' | 'webhook';
  scheduleTime?: string;
  watchPath?: string;
  conditionMode?: 'deterministic' | 'llm_judge';
  conditionExpr?: string;
  approvalPolicy?: 'always' | 'cost_above_threshold' | 'mutating_only';
  approvalThreshold?: number;
  allowEdit?: boolean;
  injectMemory?: boolean;
  optimizeTarget?: 'raw' | 'veo_en' | 'json';
  outputTarget?: 'notification' | 'save_file' | 'open_canvas' | 'media_vault';
  outputTitle?: string;
  docFormat?: 'pdf' | 'docx' | 'xlsx';
  docTheme?: string;
  quizType?: 'quiz' | 'flashcards';
  quizCount?: number;
  quizDifficulty?: 'easy' | 'medium' | 'hard';
  recoverCheckpoint?: boolean;
  videoMode?: 'frames' | 'ingredients';
  outPath?: string;
  httpMethod?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  httpUrl?: string;
  httpHeadersJson?: string;
  httpBodyJson?: string;
  switchRules?: Array<{ id: string; label: string; field?: string; operator: 'equals' | 'contains' | 'regex' | 'gt' | 'lt'; value: string }>;
  loopSeparator?: string;
  loopMaxIterations?: number;
  waitDuration?: number;
  waitUnit?: 'seconds' | 'minutes';
  transformMode?: 'template' | 'json_path' | 'regex_replace';
  transformExpr?: string;
  transformPattern?: string;
  transformReplacement?: string;
  filterField?: string;
  filterOp?: 'contains' | 'equals' | 'not_empty' | 'regex' | 'gt' | 'lt';
  filterValue?: string;
  mergeMode?: 'concat_text' | 'json_array' | 'markdown_sections';
  mergeSeparator?: string;
}

export interface WorkflowModelOption {
  id: string;
  label: string;
  provider: string;
}

export const BUILTIN_TOOLS: Array<{ id: string; label: string }> = [
  { id: 'web_search', label: 'Web Search' },
  { id: 'browser', label: 'Browser' },
  { id: 'files', label: 'Files' },
  { id: 'shell', label: 'Shell' },
  { id: 'document', label: 'Document' },
  { id: 'presentation', label: 'Presentation' },
  { id: 'code_symbols', label: 'Code Symbols' },
];

export const DOCUMENT_THEMES: Array<{ key: string; label: string; color: string }> = [
  { key: 'executive_navy', label: 'Executive Navy', color: '#1E3A5F' },
  { key: 'editorial_warm', label: 'Editorial Warm', color: '#C26D3A' },
  { key: 'tech_slate', label: 'Tech Slate', color: '#06B6D4' },
  { key: 'emerald_modern', label: 'Emerald Modern', color: '#10B981' },
  { key: 'crimson_bold', label: 'Crimson Bold', color: '#EF4444' },
  { key: 'minimal_mono', label: 'Minimal Mono', color: '#52525B' },
  { key: 'midnight_dark', label: 'Midnight Dark', color: '#0F172A' },
  { key: 'nordic_clean', label: 'Nordic Clean', color: '#0EA5E9' },
];

export function formatOutputText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
