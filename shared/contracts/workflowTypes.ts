export type NodeOrigin = 'user' | 'ai' | 'system' | 'template';
export type ProtectionLevel = 'unlocked' | 'user_locked' | 'system_protected';

export type WorkflowNodeType =
  | 'trigger'
  | 'condition'
  | 'asset'
  | 'prompt'
  | 'approval'
  | 'output'
  | 'agent'
  | 'llm'
  | 'code_runner'
  | 'image'
  | 'video'
  | 'flow_image'
  | 'flow_video'
  | 'flow_credits'
  | 'notebooklm_query'
  | 'notebooklm_audio'
  | 'notebooklm_source'
  | 'notebooklm_notes'
  | 'http_request'
  | 'switch_router'
  | 'loop_iterator'
  | 'merge_aggregator'
  | 'delay_wait'
  | 'transform_set'
  | 'filter_gate';

export type PortDataType = 'text' | 'image' | 'video' | 'file' | 'boolean' | 'any';

export interface WorkflowPort {
  id: string;
  name: string;
  type: PortDataType;
  direction: 'in' | 'out';
}

export interface TriggerNodeConfig {
  mode: 'manual' | 'schedule' | 'file_watch' | 'webhook';
  cronExpr?: string;
  watchPath?: string;
}

export interface ConditionNodeConfig {
  mode: 'deterministic' | 'llm_judge';
  modelId?: string;
  expression?: string;
  prompt?: string;
}

export interface AssetNodeConfig {
  sourceType: 'local_file' | 'media_vault';
  path?: string;
  assetId?: string;
}

export interface PromptNodeConfig {
  template: string;
  injectSharedMemory: boolean;
  optimizeTarget?: 'raw' | 'veo_en' | 'image_en' | 'json';
}

export interface ApprovalNodeConfig {
  policy: 'always' | 'cost_above_threshold' | 'mutating_only';
  costThreshold?: number;
  timeoutMinutes?: number;
  allowEditBeforeForward: boolean;
  rejectAction: 'stop' | 'loopback_previous';
}

export interface OutputNodeConfig {
  target: 'notification' | 'save_file' | 'open_canvas' | 'reels_editor';
  title?: string;
  destinationPath?: string;
}

export interface AgentNodeConfig {
  botId: string;
  modelOverride?: string;
  effort?: 'minimal' | 'low' | 'medium' | 'high' | 'auto';
  allowedTools: string[];
  executionLadder: 'api_only' | 'api_then_cdp' | 'full_hybrid';
  memoryMode?: 'none' | 'shared_memory' | 'private_memory' | 'workflow_buffer';
  attachedTools?: Array<{ kind: 'connector' | 'builtin'; id: string; toolNames?: string[]; disabled?: boolean }>;
  systemPrompt?: string;
  outputSchemaJson?: string;
}

export interface LlmNodeConfig {
  provider: 'auto' | 'gemini' | 'openrouter' | 'antigravity';
  modelId: string;
  systemPrompt?: string;
  temperature: number;
  maxTokens: number;
  outputFormat: 'text' | 'json';
  effort?: 'minimal' | 'low' | 'medium' | 'high';
}

export interface FlowImageNodeConfig {
  engine: 'google_flow_mcp' | 'gemini_api' | 'openrouter';
  model: 'Nano Banana 3' | 'Nano Banana 2.1' | 'Nano Banana 2 Lite';
  mode: 'text_to_image' | 'edit_image' | 'references';
  aspectRatio: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
  resolution: '1K' | '2K';
  referenceCount?: number;
}

export interface FlowVideoNodeConfig {
  engine: 'google_flow_mcp' | 'gemini_api';
  model: 'Omni 1.2 Flash' | 'Omni 1.1 Flash' | 'Veo 3.1 Quality' | 'Veo 3.1 Fast';
  mode: 'text_to_video' | 'frames_to_video' | 'ingredients' | 'extend';
  durationSec: 4 | 6 | 8 | 10;
  aspectRatio: '16:9' | '9:16' | '1:1';
  resolution: '720p' | '1080p' | '360p';
  cameraMotion?: 'none' | 'slow_pan' | 'dolly_in' | 'orbit';
  recoverCheckpoint: boolean;
}

export interface NotebookLmQueryConfig {
  notebookId: string;
  query: string;
  sourceIds?: string[];
}

export interface NotebookLmAudioConfig {
  notebookId: string;
  format: 'deep_dive' | 'brief';
  focusPrompt?: string;
}

export interface NotebookLmSourceConfig {
  notebookId: string;
  sourceType: 'url' | 'file' | 'text';
  sourceValue: string;
  title?: string;
}

export interface NotebookLmNotesConfig {
  notebookId: string;
  instruction?: string;
  title?: string;
}

export interface HttpRequestNodeConfig {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  headersJson?: string;
  bodyJson?: string;
  timeoutMs?: number;
}

export interface SwitchRule {
  id: string;
  label: string;
  field?: string;
  operator: 'equals' | 'contains' | 'regex' | 'gt' | 'lt';
  value: string;
}

export interface SwitchRouterNodeConfig {
  expression?: string;
  rules: SwitchRule[];
}

export interface LoopIteratorNodeConfig {
  separator?: string;
  maxIterations?: number;
}

export interface MergeAggregatorNodeConfig {
  mode: 'concat_text' | 'json_array' | 'markdown_sections';
  separator?: string;
}

export interface DelayWaitNodeConfig {
  duration: number;
  unit: 'seconds' | 'minutes';
}

export interface TransformSetNodeConfig {
  mode: 'template' | 'json_path' | 'regex_replace';
  template?: string;
  jsonPath?: string;
  pattern?: string;
  replacement?: string;
}

export interface FilterGateNodeConfig {
  operator: 'contains' | 'equals' | 'not_empty' | 'regex' | 'gt' | 'lt';
  field?: string;
  value?: string;
}

export type AnyNodeConfig =
  | { type: 'trigger'; config: TriggerNodeConfig }
  | { type: 'condition'; config: ConditionNodeConfig }
  | { type: 'asset'; config: AssetNodeConfig }
  | { type: 'prompt'; config: PromptNodeConfig }
  | { type: 'approval'; config: ApprovalNodeConfig }
  | { type: 'output'; config: OutputNodeConfig }
  | { type: 'agent'; config: AgentNodeConfig }
  | { type: 'llm'; config: LlmNodeConfig }
  | { type: 'code_runner'; config: Record<string, unknown> }
  | { type: 'image'; config: FlowImageNodeConfig }
  | { type: 'video'; config: FlowVideoNodeConfig }
  | { type: 'flow_image'; config: FlowImageNodeConfig }
  | { type: 'flow_video'; config: FlowVideoNodeConfig }
  | { type: 'flow_credits'; config: Record<string, unknown> }
  | { type: 'notebooklm_query'; config: NotebookLmQueryConfig }
  | { type: 'notebooklm_audio'; config: NotebookLmAudioConfig }
  | { type: 'notebooklm_source'; config: NotebookLmSourceConfig }
  | { type: 'notebooklm_notes'; config: NotebookLmNotesConfig }
  | { type: 'http_request'; config: HttpRequestNodeConfig }
  | { type: 'switch_router'; config: SwitchRouterNodeConfig }
  | { type: 'loop_iterator'; config: LoopIteratorNodeConfig }
  | { type: 'merge_aggregator'; config: MergeAggregatorNodeConfig }
  | { type: 'delay_wait'; config: DelayWaitNodeConfig }
  | { type: 'transform_set'; config: TransformSetNodeConfig }
  | { type: 'filter_gate'; config: FilterGateNodeConfig };

export interface WorkflowNode {
  id: string;
  type: WorkflowNodeType;
  title: string;
  x: number;
  y: number;
  data: AnyNodeConfig;
  origin?: NodeOrigin;
  owner?: string;
  protectionLevel?: ProtectionLevel;
  locked?: boolean;
  createdBy?: string;
  createdAt?: string;
  status?: 'idle' | 'running' | 'waiting_approval' | 'completed' | 'error' | 'filtered';
  lastOutput?: unknown;
  lastCostUsd?: number;
  lastError?: string;
}

export interface WorkflowConnection {
  id: string;
  fromNodeId: string;
  fromPortId: string;
  toNodeId: string;
  toPortId: string;
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  nodes: WorkflowNode[];
  connections: WorkflowConnection[];
  updatedAt: string;
}
