import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { UsageMetadata } from '../../providers/completion.ts';
import { getCachedModel } from '../../../modules/tasks/modelCapabilities.ts';
import type { ProviderId } from '../../contracts/types.ts';

export interface UsageLedgerEntry {
  id: string;
  provider: ProviderId;
  model: string;
  agentId?: string;
  taskId?: string;
  planId?: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
  costIsEstimated: boolean;
  createdAt: string;
}

export interface UsageSummary {
  totalRequests: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  entriesWithPricing: number;
  entriesWithoutPricing: number;
}

interface UsageRow {
  id: string;
  provider: ProviderId;
  model: string;
  agent_id: string | null;
  task_id: string | null;
  plan_id: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number | null;
  cost_is_estimated: number;
  created_at: string;
}

export class SqliteUsageRepository {
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
  }

  recordUsage(input: {
    provider: ProviderId;
    model: string;
    agentId?: string;
    taskId?: string;
    planId?: string;
    usage?: UsageMetadata;
  }): UsageLedgerEntry | null {
    const u = input.usage;
    if (!u) return null;
    const promptTokens = typeof u.promptTokens === 'number' && Number.isFinite(u.promptTokens) ? Math.max(0, Math.round(u.promptTokens)) : 0;
    const completionTokens = typeof u.completionTokens === 'number' && Number.isFinite(u.completionTokens) ? Math.max(0, Math.round(u.completionTokens)) : 0;
    const totalTokens =
      typeof u.totalTokens === 'number' && Number.isFinite(u.totalTokens)
        ? Math.max(0, Math.round(u.totalTokens))
        : promptTokens + completionTokens;
    // Never fabricate token counts
    if (promptTokens === 0 && completionTokens === 0 && totalTokens === 0) return null;

    let estimatedCostUsd: number | null = null;
    let costIsEstimated = false;
    const cached = getCachedModel(input.provider, input.model);
    if (
      cached &&
      typeof cached.pricingInput === 'number' &&
      Number.isFinite(cached.pricingInput) &&
      typeof cached.pricingOutput === 'number' &&
      Number.isFinite(cached.pricingOutput)
    ) {
      estimatedCostUsd = Number((promptTokens * cached.pricingInput + completionTokens * cached.pricingOutput).toFixed(8));
      costIsEstimated = true;
    }

    const id = `usage-${randomUUID()}`;
    const createdAt = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO usage_ledger
          (id, provider, model, agent_id, task_id, plan_id, prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, cost_is_estimated, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        input.provider,
        input.model,
        input.agentId ?? null,
        input.taskId ?? null,
        input.planId ?? null,
        promptTokens,
        completionTokens,
        totalTokens,
        estimatedCostUsd,
        costIsEstimated ? 1 : 0,
        createdAt,
      );

    return {
      id,
      provider: input.provider,
      model: input.model,
      agentId: input.agentId,
      taskId: input.taskId,
      planId: input.planId,
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd,
      costIsEstimated,
      createdAt,
    };
  }

  listLedger(limit = 50): UsageLedgerEntry[] {
    const safeLimit = Math.min(200, Math.max(1, Math.round(limit)));
    const rows = this.db
      .prepare('SELECT * FROM usage_ledger ORDER BY created_at DESC LIMIT ?')
      .all(safeLimit) as unknown as UsageRow[];
    return rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      model: r.model,
      agentId: r.agent_id ?? undefined,
      taskId: r.task_id ?? undefined,
      planId: r.plan_id ?? undefined,
      promptTokens: Number(r.prompt_tokens),
      completionTokens: Number(r.completion_tokens),
      totalTokens: Number(r.total_tokens),
      estimatedCostUsd: r.estimated_cost_usd === null ? null : Number(r.estimated_cost_usd),
      costIsEstimated: Boolean(r.cost_is_estimated),
      createdAt: r.created_at,
    }));
  }

  getSummary(): UsageSummary {
    const row = this.db
      .prepare(`
        SELECT
          COUNT(*) AS total_requests,
          COALESCE(SUM(prompt_tokens), 0) AS total_prompt,
          COALESCE(SUM(completion_tokens), 0) AS total_completion,
          COALESCE(SUM(total_tokens), 0) AS total_tokens,
          COALESCE(SUM(CASE WHEN estimated_cost_usd IS NOT NULL THEN estimated_cost_usd ELSE 0 END), 0) AS total_cost,
          SUM(CASE WHEN estimated_cost_usd IS NOT NULL THEN 1 ELSE 0 END) AS with_pricing,
          SUM(CASE WHEN estimated_cost_usd IS NULL THEN 1 ELSE 0 END) AS without_pricing
        FROM usage_ledger
      `)
      .get() as {
      total_requests: number;
      total_prompt: number;
      total_completion: number;
      total_tokens: number;
      total_cost: number;
      with_pricing: number | null;
      without_pricing: number | null;
    };
    return {
      totalRequests: Number(row?.total_requests ?? 0),
      totalPromptTokens: Number(row?.total_prompt ?? 0),
      totalCompletionTokens: Number(row?.total_completion ?? 0),
      totalTokens: Number(row?.total_tokens ?? 0),
      estimatedCostUsd: Number(Number(row?.total_cost ?? 0).toFixed(8)),
      entriesWithPricing: Number(row?.with_pricing ?? 0),
      entriesWithoutPricing: Number(row?.without_pricing ?? 0),
    };
  }
}


