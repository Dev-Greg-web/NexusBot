import type { DatabaseSync } from 'node:sqlite';
import type { ProviderId } from '../../shared/contracts/types.ts';
import type { AgentNodeConfig, WorkflowNode } from '../../shared/contracts/workflowTypes.ts';
import { routeChatStream } from '../router/router.ts';
import { DEFAULT_ACTIVE_GEMINI_MODEL, isAllowedGeminiModel, isDeprecatedModelId } from '../../shared/providers/deprecatedModels.ts';
import { searchWeb } from '../tools/webSearch.ts';
import { stripToolCallJson } from './markdownToDocSpec.ts';
import { buildDefaultHedgeCandidates, runHedgedRouterText } from './workflowContentLlm.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { SqliteMemoryRepository } from '../memory/sqliteMemoryRepo.ts';
import { SqliteAgentMemoryRepository } from '../memory/sqliteAgentMemoryRepo.ts';
import { ConnectorRepository } from '../connectors/connectorRepo.ts';
import {
  resolveWorkflowTemplate,
  type ExpressionContext,
  type WorkflowNodeOutputEntry,
} from './workflowExpressionResolver.ts';

function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  if (!candidate.startsWith('{') && !candidate.startsWith('[')) return null;
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

function extractInlineToolCall(text: string): { tool: string; args: Record<string, unknown> } | null {
  const tagMatch = text.match(/<tool_call\b[^>]*>([\s\S]*?)<\/tool_call>/i);
  const raw = tagMatch ? tagMatch[1].trim() : text.trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    const tool = String(obj.tool ?? obj.tool_name ?? obj.toolName ?? '').trim().toLowerCase();
    const args = (obj.arguments ?? obj.args ?? obj.parameters ?? obj.input) as Record<string, unknown> | undefined;
    if (tool && args && typeof args === 'object' && !Array.isArray(args)) {
      return { tool, args };
    }
  } catch { /* not a JSON tool call */ }
  return null;
}

function sanitizeFallbacks(list: Array<{ provider: ProviderId; modelId: string }>) {
  return list.filter((f) =>
    f.provider === 'gemini' ? isAllowedGeminiModel(f.modelId) && !isDeprecatedModelId(f.modelId) : !isDeprecatedModelId(f.modelId),
  );
}

function buildWorkflowBufferBlock(nodes: Record<string, WorkflowNodeOutputEntry> | undefined): string | null {
  if (!nodes) return null;
  const entries = Object.entries(nodes);
  if (entries.length === 0) return null;
  const lines = ['## WORKFLOW BUFFER (previous steps)'];
  let used = lines[0].length;
  for (const [id, entry] of entries) {
    const label = entry.label ? `${entry.label} (${id})` : id;
    const raw = entry.output ?? entry.json;
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
    const line = `- ${label}: ${text.slice(0, 600)}`;
    if (used + line.length + 1 > 3000) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.length > 1 ? lines.join('\n') : null;
}

export function buildAttachedToolsPrompt(
  db: DatabaseSync,
  attachedTools: AgentNodeConfig['attachedTools'],
): { block: string | null; toolNames: string[] } {
  if (!attachedTools || attachedTools.length === 0) return { block: null, toolNames: [] };
  const connectors = new ConnectorRepository(db).list();
  const lines: string[] = ['## ATTACHED TOOLS (use ONLY these selected tools)'];
  const toolNames: string[] = [];

  for (const item of attachedTools) {
    if (item.disabled) continue;
    if (item.kind === 'builtin') {
      toolNames.push(item.id);
      lines.push(`- [builtin] ${item.id}${item.toolNames?.length ? ` (${item.toolNames.join(', ')})` : ''}`);
    } else if (item.kind === 'connector') {
      const conn = connectors.find((c) => c.id === item.id);
      const allowed =
        item.toolNames && item.toolNames.length > 0
          ? item.toolNames
          : (conn?.tools ?? []).map((t) => t.name);
      const prefix = conn?.kind === 'rest_api' ? `api_${item.id}_` : `mcp_${item.id}_`;
      toolNames.push(...allowed.map((t) => `${prefix}${t}`));
      lines.push(`- [connector:${item.id}] ${conn?.name ?? item.id}: ${allowed.join(', ') || '(no tools discovered)'}`);
    }
  }
  return { block: lines.length > 1 ? lines.join('\n') : null, toolNames };
}

export async function executeAgentOrLlmNode(opts: {
  node: WorkflowNode;
  nodeType: 'agent' | 'llm';
  inputs: Record<string, unknown>;
  exprCtx: ExpressionContext;
  db: DatabaseSync;
  nodes?: Record<string, WorkflowNodeOutputEntry>;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; output: unknown; json?: unknown; costEstimate?: number; error?: string }> {
  const { node, nodeType, inputs, exprCtx, db, nodes, signal } = opts;
  const cfg = (node.data?.config ?? {}) as Record<string, unknown>;
  const isAgent = nodeType === 'agent';
  const rawPrompt = String(inputs.prompt ?? inputs.text ?? cfg.prompt ?? '');
  const userPrompt = resolveWorkflowTemplate(rawPrompt, exprCtx);
  const botId = isAgent ? String(cfg.botId ?? 'workflow-agent') : 'workflow-llm';
  const memoryMode = (cfg.memoryMode as AgentNodeConfig['memoryMode']) ?? 'none';

  const agentRec = isAgent ? new SqliteAgentRepository(db).getById(botId) : null;

  const systemParts: string[] = [];
  if (typeof cfg.systemPrompt === 'string' && cfg.systemPrompt.trim()) {
    systemParts.push(resolveWorkflowTemplate(cfg.systemPrompt, exprCtx));
  }
  if (memoryMode === 'shared_memory') {
    const mem = new SqliteMemoryRepository(db).buildPromptBlock();
    if (mem) systemParts.push(mem.slice(0, 4000));
  } else if (memoryMode === 'private_memory') {
    const pmem = new SqliteAgentMemoryRepository(db).buildPrivateMemoryBlock(botId);
    if (pmem) systemParts.push(pmem.slice(0, 4000));
  } else if (memoryMode === 'workflow_buffer') {
    const buf = buildWorkflowBufferBlock(nodes);
    if (buf) systemParts.push(buf);
  }
  const { block: toolsBlock, toolNames } = buildAttachedToolsPrompt(
    db,
    cfg.attachedTools as AgentNodeConfig['attachedTools'],
  );
  if (toolsBlock) systemParts.push(toolsBlock);
  if (typeof cfg.outputSchemaJson === 'string' && cfg.outputSchemaJson.trim()) {
    systemParts.push(`Respond strictly with valid JSON matching schema:\n${cfg.outputSchemaJson.trim()}`);
  }

  const reqProvider = String(cfg.provider ?? agentRec?.aiConfig?.primary?.provider ?? 'auto');
  const reqModel = String(cfg.modelOverride ?? cfg.modelId ?? agentRec?.aiConfig?.primary?.modelId ?? '');
  const rawEffort = String(cfg.effort ?? 'low');
  const effort = (rawEffort === 'minimal' || rawEffort === 'auto' ? 'low' : rawEffort) as
    | 'low'
    | 'medium'
    | 'high';

  let outputText = '';
  let streamError: string | undefined;
  let usedProvider = reqProvider;
  let usedModel = reqModel;

  const isGemini4 = /^gemini-4/i.test(reqModel) || reqProvider === 'auto' || !reqModel;
  const nodeTimeoutMs = isGemini4 ? 90_000 : 30_000;
  const primaryRef =
    reqProvider === 'auto' || !reqModel
      ? { provider: 'gemini' as const, modelId: DEFAULT_ACTIVE_GEMINI_MODEL }
      : { provider: reqProvider as 'gemini' | 'openrouter' | 'antigravity', modelId: reqModel };
  const safeFallbacks = sanitizeFallbacks([
    ...(agentRec?.aiConfig?.fallbacks ?? []),
    ...buildDefaultHedgeCandidates(),
  ]);

  const runStreamOnce = async (promptText: string) => {
    let text = '';
    let err: string | undefined;
    let prov = reqProvider;
    let mod = reqModel;
    await routeChatStream(
      {
        botId,
        botName: agentRec?.name ?? (isAgent ? 'Workflow Agent' : 'LLM Node'),
        mode: 'auto_fallback',
        primary: primaryRef,
        fallbacks: safeFallbacks,
        freePoolIds: agentRec?.aiConfig?.freePoolIds ?? [],
        useOpenRouterFreeAuto: true,
        params: {
          temperature: typeof cfg.temperature === 'number' ? cfg.temperature : 0.4,
          maxTokens: typeof cfg.maxTokens === 'number' ? cfg.maxTokens : 2048,
          effort,
        },
        messages: [
          ...(systemParts.length > 0 ? [{ role: 'system' as const, content: systemParts.join('\n\n') }] : []),
          { role: 'user' as const, content: promptText },
        ],
      },
      (ev) => {
        if (ev.type === 'delta') text = ev.replace ? ev.text : text + ev.text;
        if (ev.type === 'error') err = ev.message;
        if (ev.type === 'done' && ev.provider) prov = ev.provider;
        if (ev.type === 'done' && ev.modelId) mod = ev.modelId;
      },
      signal,
    );
    return { text, err, prov, mod };
  };

  const isIdempotentLlm = nodeType === 'llm' && toolNames.length === 0;
  if (isIdempotentLlm) {
    const hedgePool = sanitizeFallbacks(
      reqProvider !== 'auto' && reqModel
        ? [{ provider: reqProvider as 'gemini' | 'openrouter' | 'antigravity', modelId: reqModel }, ...buildDefaultHedgeCandidates()]
        : buildDefaultHedgeCandidates(),
    );
    const res = await runHedgedRouterText({
      botId,
      botName: agentRec?.name ?? 'LLM Node',
      systemPrompt: systemParts.length > 0 ? systemParts.join('\n\n') : undefined,
      userPrompt,
      temperature: typeof cfg.temperature === 'number' ? cfg.temperature : 0.4,
      maxTokens: typeof cfg.maxTokens === 'number' ? cfg.maxTokens : 2048,
      effort,
      candidates: hedgePool,
      timeoutMs: nodeTimeoutMs,
      hedgeDelayMs: isGemini4 ? 12_000 : 4500,
      signal,
    });
    if (!res.ok) streamError = res.error;
    else { outputText = res.text; usedProvider = res.provider; usedModel = res.modelId; }
  } else {
    const first = await runStreamOnce(userPrompt);
    outputText = first.text;
    streamError = first.err;
    usedProvider = first.prov;
    usedModel = first.mod;
    if ((streamError || !outputText.trim()) && !signal?.aborted) {
      const recoveryPool = sanitizeFallbacks(
        buildDefaultHedgeCandidates().filter(
          (c) => !(c.provider === usedProvider && c.modelId === usedModel),
        ),
      );
      if (recoveryPool.length > 0) {
        const recovered = await runHedgedRouterText({
          botId, botName: agentRec?.name ?? 'Workflow Agent',
          systemPrompt: systemParts.length > 0 ? systemParts.join('\n\n') : undefined,
          userPrompt, temperature: typeof cfg.temperature === 'number' ? cfg.temperature : 0.4,
          maxTokens: typeof cfg.maxTokens === 'number' ? cfg.maxTokens : 2048,
          effort, candidates: recoveryPool, timeoutMs: nodeTimeoutMs, hedgeDelayMs: 6000, signal,
        });
        if (recovered.ok && recovered.text.trim()) {
          outputText = recovered.text; streamError = undefined;
          usedProvider = recovered.provider; usedModel = recovered.modelId;
        }
      }
    }
  }

  if (streamError) return { ok: false, output: null, error: streamError };

  const pendingTool = extractInlineToolCall(outputText);
  if (pendingTool && (pendingTool.tool === 'web_search' || pendingTool.tool === 'search_web' || pendingTool.tool === 'tavily_search')) {
    const query = String(pendingTool.args.query ?? pendingTool.args.q ?? userPrompt).trim();
    if (query) {
      const searchRes = await searchWeb(query).catch(() => null);
      const items = Array.isArray(searchRes)
        ? searchRes
        : (searchRes && typeof searchRes === 'object' && 'results' in searchRes && Array.isArray((searchRes as { results?: unknown[] }).results))
          ? ((searchRes as { results: Array<{ title?: string; url?: string; snippet?: string; content?: string }> }).results)
          : [];
      const summary = items.length > 0
        ? items
            .slice(0, 6)
            .map((r, i) => `${i + 1}. ${r.title ?? ''} (${r.url ?? ''}): ${(r.snippet || r.content || '').slice(0, 220)}`)
            .join('\n')
        : 'Brak wyników wyszukiwania.';
      const followUp = await runStreamOnce(
        `${userPrompt}\n\nWyniki wyszukiwania dla zapytania "${query}":\n${summary}\n\nNa podstawie powyższych wyników napisz kompletny, czytelny raport po polsku (bez zwracania surowego JSON wywołania narzędzia).`,
      );
      if (!followUp.err && followUp.text.trim()) {
        outputText = followUp.text;
        usedProvider = followUp.prov;
        usedModel = followUp.mod;
      }
    }
  }

  outputText = stripToolCallJson(outputText);
  const parsedJson = tryParseJson(outputText);
  const structured = {
    text: outputText,
    json: parsedJson,
    model: usedModel || undefined,
    provider: usedProvider || undefined,
    agentId: botId,
    memoryMode,
    toolsUsed: toolNames,
  };
  return {
    ok: true,
    output: nodeType === 'llm' && !cfg.outputSchemaJson ? outputText : structured,
    json: parsedJson ?? structured,
    costEstimate: 0.001,
  };
}
