import type { DatabaseSync } from 'node:sqlite';
import { createApprovalRequest } from '../approvals/approvalInboxService.ts';
import { ConnectorRepository } from '../connectors/connectorRepo.ts';
import { connectorManager } from '../connectors/connectorManager.ts';
import { resolveWorkflowArgs, type ExpressionContext } from './workflowExpressionResolver.ts';
import { detectSourceTypeAndMime } from './workflowMcpOptions.ts';

export interface McpStepResult {
  ok: boolean;
  output: unknown;
  json?: unknown;
  status?: string;
  costEstimate?: number;
  error?: string;
}

const NOTEBOOKLM_ALIASES: Record<string, Array<{ connectorId: string; toolName: string }>> = {
  notebooklm_query: [
    { connectorId: 'gemini-notebook-mcp', toolName: 'notebook_query' },
    { connectorId: 'google-notebook-official', toolName: 'ask_notebook' },
  ],
  notebooklm_audio: [
    { connectorId: 'gemini-notebook-mcp', toolName: 'studio_create' },
  ],
  notebooklm_source: [
    { connectorId: 'gemini-notebook-mcp', toolName: 'source_add' },
    { connectorId: 'google-notebook-official', toolName: 'create_source' },
  ],
  notebooklm_notes: [
    { connectorId: 'gemini-notebook-mcp', toolName: 'note' },
  ],
};

function buildFullToolName(kind: string, connectorId: string, rawToolName: string): string {
  const prefix = kind === 'rest_api' ? 'api_' : 'mcp_';
  return `${prefix}${connectorId}_${rawToolName}`;
}

export function resolveConnectorToolName(
  db: DatabaseSync,
  toolName: string,
  connectorId?: string,
): string | null {
  const trimmed = toolName.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('mcp_') || trimmed.startsWith('api_')) {
    return trimmed;
  }

  const repo = new ConnectorRepository(db);
  const connectors = repo.list();

  if (connectorId?.trim()) {
    const target = connectors.find((c) => c.id === connectorId.trim());
    if (target) {
      return buildFullToolName(target.kind, target.id, trimmed);
    }
  }

  // Auto-discover active connector owning a tool with this exact name
  for (const c of connectors) {
    if (!c.enabled) continue;
    if (c.tools.some((t) => t.name === trimmed)) {
      return buildFullToolName(c.kind, c.id, trimmed);
    }
  }

  // Fallback: also check disabled connectors if none enabled matched
  for (const c of connectors) {
    if (c.tools.some((t) => t.name === trimmed)) {
      return buildFullToolName(c.kind, c.id, trimmed);
    }
  }

  return null;
}

export function resolveNotebookLmTool(
  db: DatabaseSync,
  nodeType: string,
): string | null {
  const candidates = NOTEBOOKLM_ALIASES[nodeType] ?? [];
  const repo = new ConnectorRepository(db);
  const connectors = repo.list();

  // First pass: prefer enabled connectors whose tool list contains the candidate tool
  for (const cand of candidates) {
    const conn = connectors.find((c) => c.id === cand.connectorId && c.enabled);
    if (conn && conn.tools.some((t) => t.name === cand.toolName)) {
      return buildFullToolName(conn.kind, conn.id, cand.toolName);
    }
  }

  // Second pass: any enabled connector owning one of the candidate tool names
  for (const cand of candidates) {
    const conn = connectors.find(
      (c) => c.enabled && c.tools.some((t) => t.name === cand.toolName),
    );
    if (conn) {
      return buildFullToolName(conn.kind, conn.id, cand.toolName);
    }
  }

  // Third pass: preferred enabled alias even before discovery
  for (const cand of candidates) {
    const conn = connectors.find((c) => c.id === cand.connectorId && c.enabled);
    if (conn) {
      return buildFullToolName(conn.kind, conn.id, cand.toolName);
    }
  }

  return null;
}

export async function callResolvedMcpTool(opts: {
  db: DatabaseSync;
  toolName: string;
  connectorId?: string;
  toolArgs?: Record<string, unknown>;
  exprCtx: ExpressionContext;
  agentId?: string;
  approved?: boolean;
  durationSec?: number;
}): Promise<McpStepResult> {
  const resolvedArgs = resolveWorkflowArgs(opts.toolArgs ?? {}, opts.exprCtx);
  const rawSourceVal = String(resolvedArgs.source ?? resolvedArgs.source_url ?? resolvedArgs.content ?? '').trim();
  if (rawSourceVal && (!resolvedArgs.source_type || !resolvedArgs.mimeType)) {
    const detected = detectSourceTypeAndMime(rawSourceVal);
    if (!resolvedArgs.source_type && ('source' in resolvedArgs || 'source_url' in resolvedArgs)) {
      resolvedArgs.source_type = detected.sourceType;
    }
    if (detected.mimeType && !resolvedArgs.mimeType && !resolvedArgs.mime_type) {
      resolvedArgs.mimeType = detected.mimeType;
    }
  }
  const fullToolName = resolveConnectorToolName(opts.db, opts.toolName, opts.connectorId);
  if (!fullToolName) {
    return {
      ok: false,
      output: null,
      error: `Nie znaleziono aktywnego konektora dla narzędzia "${opts.toolName}".`,
    };
  }

  const isFlowVideo =
    fullToolName.endsWith('_flow_generate_video') || opts.toolName === 'flow_generate_video';
  if (isFlowVideo) {
    const isRecover = resolvedArgs.recover === true;
    const isApproved = opts.approved === true || resolvedArgs.approved === true;
    if (!isRecover && !isApproved) {
      const creditCostMap: Record<number, number> = { 4: 7, 6: 10, 8: 12, 10: 15 };
      const dur = Number(resolvedArgs.duration ?? opts.durationSec ?? 8);
      const credits = creditCostMap[dur] ?? 12;
      const costUsd = credits * 0.01;
      try {
        createApprovalRequest(opts.db, {
          kind: 'flow_video_credits',
          title: 'Google Flow — generowanie wideo',
          summary: `Wymagane potwierdzenie płatnych kredytów (${credits} kredytów, ~$${costUsd.toFixed(2)}) dla klipu ${dur}s.`,
          payload: resolvedArgs,
          costLabel: `${credits} kr · ~$${costUsd.toFixed(2)}`,
          sourceId: fullToolName,
        });
      } catch {
        // Non-fatal if approval table unavailable
      }
      return {
        ok: false,
        status: 'waiting_approval',
        output: null,
        costEstimate: costUsd,
        error: `Wymagane potwierdzenie płatnych kredytów Google Flow (${credits} kredytów, ~$${costUsd.toFixed(2)}).`,
      };
    }
  }

  const res = await connectorManager.callConnectorTool(
    opts.db,
    fullToolName,
    resolvedArgs,
    opts.agentId,
  );
  if (!res.ok) {
    return { ok: false, output: null, error: res.error };
  }

  let parsedJson: unknown = undefined;
  try {
    parsedJson = JSON.parse(res.text);
  } catch {
    // text may contain screen guard wrapper
  }
  return {
    ok: true,
    output: res.text,
    json: parsedJson,
    costEstimate: 0,
  };
}
