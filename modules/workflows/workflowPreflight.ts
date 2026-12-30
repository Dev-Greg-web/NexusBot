import type { DatabaseSync } from 'node:sqlite';
import type { WorkflowConnection, WorkflowNode } from '../../shared/contracts/workflowTypes.ts';
import { isDeprecatedModelId } from '../../shared/providers/deprecatedModels.ts';
import { ConnectorRepository } from '../connectors/connectorRepo.ts';
import { isCircuitOpen } from '../router/providerHealthRanker.ts';
import { buildDefaultHedgeCandidates } from './workflowContentLlm.ts';
import { computeTopologicalWaves } from './workflowDagRunner.ts';

export interface PreflightIssue {
  code: 'cycle' | 'no_healthy_llm' | 'connector_disconnected' | 'deprecated_model';
  severity: 'error' | 'warning';
  nodeId?: string;
  message: string;
}

export interface WorkflowPreflightResult {
  ok: boolean;
  checkedAt: string;
  durationMs: number;
  healthyLlmCount: number;
  issues: PreflightIssue[];
}

export function runWorkflowPreflight(
  db: DatabaseSync,
  nodes: WorkflowNode[],
  connections: WorkflowConnection[],
): WorkflowPreflightResult {
  const started = Date.now();
  const issues: PreflightIssue[] = [];

  const waves = computeTopologicalWaves(nodes, connections);
  if (!waves.ok) {
    issues.push({ code: 'cycle', severity: 'error', message: waves.error });
  }

  const defaultPool = buildDefaultHedgeCandidates();
  const healthyLlmCount = defaultPool.filter((c) => !isCircuitOpen(c.provider, c.modelId)).length;
  if (healthyLlmCount === 0) {
    issues.push({
      code: 'no_healthy_llm',
      severity: 'error',
      message: 'Wszyscy domyślni providerzy LLM mają otwarty Circuit Breaker.',
    });
  }

  const connectors = new ConnectorRepository(db).list();
  const connMap = new Map(connectors.map((c) => [c.id, c]));

  for (const node of nodes) {
    const cfg = (node.data?.config ?? {}) as Record<string, unknown>;
    const modelId = String(cfg.modelOverride ?? cfg.modelId ?? cfg.model ?? '').trim();
    if (modelId && isDeprecatedModelId(modelId)) {
      issues.push({
        code: 'deprecated_model',
        severity: 'warning',
        nodeId: node.id,
        message: `Węzeł "${node.title}" używa wycofanego modelu "${modelId}".`,
      });
    }

    const reqConnectorId = typeof cfg.connectorId === 'string' && cfg.connectorId.trim() ? cfg.connectorId.trim() : '';
    if (reqConnectorId) {
      const conn = connMap.get(reqConnectorId);
      if (!conn || !conn.enabled || conn.status !== 'connected') {
        issues.push({
          code: 'connector_disconnected',
          severity: 'error',
          nodeId: node.id,
          message: `Węzeł "${node.title}" wymaga aktywnego konektora "${reqConnectorId}" (obecnie niedostępny/rozłączony).`,
        });
      }
    }
  }

  const hasError = issues.some((i) => i.severity === 'error');
  return {
    ok: !hasError,
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    healthyLlmCount,
    issues,
  };
}
