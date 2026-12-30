import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import {
  resolveWorkflowArgs,
  resolveWorkflowExpression,
  resolveWorkflowTemplate,
} from '../../modules/workflows/workflowExpressionResolver.ts';
import { executeWorkflowStep } from '../../modules/workflows/workflowEngine.ts';
import { runWorkflowDagWaves } from '../../modules/workflows/workflowDagRunner.ts';
import { ConnectorRepository } from '../../modules/connectors/connectorRepo.ts';
import { connectorManager } from '../../modules/connectors/connectorManager.ts';
import type { WorkflowConnection, WorkflowNode } from '../../shared/contracts/workflowTypes.ts';

function makeNode(
  id: string,
  type: WorkflowNode['type'],
  title: string,
  config: Record<string, unknown>,
): WorkflowNode {
  return {
    id,
    type,
    title,
    x: 0,
    y: 0,
    data: { type, config } as WorkflowNode['data'],
  };
}

describe('workflowSpeedAndExecution', () => {
  let db: DatabaseSync;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    runMigrations(db);
  });

  it('resolves {{ }} expressions safely and blocks prototype pollution', () => {
    const ctx = {
      input: { content: { parts: [{ text: 'Cześć NEXUS' }] } },
      nodes: {
        n1: { output: 'Wartość N1', json: { score: 95 }, label: 'Gemini' },
      },
      variables: { topic: 'AI Workflows' },
    };

    expect(resolveWorkflowExpression('{{ $json.content.parts[0].text }}', ctx)).toBe('Cześć NEXUS');
    expect(resolveWorkflowExpression('{{ nodes.n1.output }}', ctx)).toBe('Wartość N1');
    expect(resolveWorkflowExpression('{{ $node["Gemini"].json.score }}', ctx)).toBe(95);
    expect(resolveWorkflowExpression('{{ topic }}', ctx)).toBe('AI Workflows');
    expect(resolveWorkflowExpression('{{ $json.__proto__.polluted }}', ctx)).toBeUndefined();
    expect(resolveWorkflowExpression('{{ $json.constructor.prototype }}', ctx)).toBeUndefined();

    expect(resolveWorkflowTemplate('Temat: {{ topic }} | Wynik: {{ $node["Gemini"].json.score }}', ctx))
      .toBe('Temat: AI Workflows | Wynik: 95');

    const args = resolveWorkflowArgs(
      {
        query: '{{ topic }}',
        nested: ['{{ $json.content.parts[0].text }}'],
        score: '{{ $node["Gemini"].json.score }}',
        __proto__: { bad: true } as unknown as Record<string, unknown>,
      },
      ctx,
    );
    expect(args.query).toBe('AI Workflows');
    expect(args.nested).toEqual(['Cześć NEXUS']);
    expect(args.score).toBe(95);
    expect(Object.prototype.hasOwnProperty.call(args, '__proto__')).toBe(false);
  });

  it('executes trigger + prompt + transform_set in < 50ms with zero LLM calls', async () => {
    const started = Date.now();
    const trigRes = await executeWorkflowStep({
      node: makeNode('t1', 'trigger', 'Start', { mode: 'manual' }),
      inputs: { payload: 'abc' },
      workflowId: 'wf-fast',
      db,
      variables: { topic: 'Szybki Test' },
    });
    expect(trigRes.ok).toBe(true);
    expect(trigRes.costEstimate).toBe(0);
    expect((trigRes.output as Record<string, unknown>).topic).toBe('Szybki Test');

    const promptRes = await executeWorkflowStep({
      node: makeNode('p1', 'prompt', 'Prompt', { template: 'Analiza: {{ topic }} ({{ payload }})', injectSharedMemory: false }),
      inputs: trigRes.output as Record<string, unknown>,
      workflowId: 'wf-fast',
      db,
      variables: { topic: 'Szybki Test' },
    });
    expect(promptRes.ok).toBe(true);
    expect(promptRes.output).toBe('Analiza: Szybki Test (abc)');

    const trRes = await executeWorkflowStep({
      node: makeNode('tr1', 'transform_set', 'Transform', { mode: 'template', template: '[OK] {{ $json }}' }),
      inputs: { input: promptRes.output },
      workflowId: 'wf-fast',
      db,
    });
    expect(trRes.ok).toBe(true);
    expect(trRes.output).toBe('[OK] Analiza: Szybki Test (abc)');
    expect(Date.now() - started).toBeLessThan(50);
  });

  it('runs independent DAG branches in parallel waves and propagates outputs to downstream nodes', async () => {
    const nodes: WorkflowNode[] = [
      makeNode('start', 'trigger', 'Start', { mode: 'manual' }),
      makeNode('b1', 'delay_wait', 'Branch 1', { durationMs: 80 }),
      makeNode('b2', 'delay_wait', 'Branch 2', { durationMs: 80 }),
      makeNode('a', 'transform_set', 'Node A', { mode: 'template', template: 'Payload-{{ topic }}' }),
      makeNode('b', 'transform_set', 'Node B', { mode: 'template', template: 'Got: {{ $json }}' }),
    ];
    const connections: WorkflowConnection[] = [
      { id: 'c1', fromNodeId: 'start', fromPortId: 'out', toNodeId: 'b1', toPortId: 'in' },
      { id: 'c2', fromNodeId: 'start', fromPortId: 'out', toNodeId: 'b2', toPortId: 'in' },
      { id: 'c3', fromNodeId: 'b1', fromPortId: 'out', toNodeId: 'a', toPortId: 'in' },
      { id: 'c4', fromNodeId: 'a', fromPortId: 'out', toNodeId: 'b', toPortId: 'in' },
    ];

    const started = Date.now();
    const res = await runWorkflowDagWaves({
      db,
      workflowId: 'wf-wave',
      nodes,
      connections,
      variables: { topic: 'DAG' },
    });
    const elapsed = Date.now() - started;

    expect(res.status).toBe('completed');
    expect(elapsed).toBeLessThan(150);
    expect(res.nodeStates.a.output).toBe('Payload-DAG');
    expect(res.nodeStates.b.output).toBe('Got: Payload-DAG');
    expect(res.waves[1].sort()).toEqual(['b1', 'b2']);
  });

  it('auto-resolves unprefixed MCP toolName from active ConnectorRepository', async () => {
    const repo = new ConnectorRepository(db);
    repo.create({
      id: 'demo-mcp',
      name: 'Demo MCP',
      kind: 'mcp_stdio',
      enabled: true,
      config: { command: 'node', args: [] },
      tools: [{ name: 'ping_service', description: 'Ping', inputSchema: { type: 'object' } }],
    } as Parameters<ConnectorRepository['create']>[0]);
    repo.update('demo-mcp', {
      enabled: true,
      tools: [{ name: 'ping_service', description: 'Ping', inputSchema: { type: 'object' } }],
    });

    const spy = vi.spyOn(connectorManager, 'callConnectorTool').mockResolvedValueOnce({
      ok: true,
      text: '{"pong":true}',
    });

    const res = await executeWorkflowStep({
      node: makeNode('m1', 'mcp_tool' as WorkflowNode['type'], 'MCP Ping', {
        toolName: 'ping_service',
        toolArgs: { target: '{{ topic }}' },
      }),
      inputs: {},
      workflowId: 'wf-mcp',
      db,
      variables: { topic: 'nexus' },
    });

    expect(res.ok).toBe(true);
    expect(spy).toHaveBeenCalledWith(db, 'mcp_demo-mcp_ping_service', { target: 'nexus' }, undefined);
    spy.mockRestore();
  });

  it('stops downstream branch when filter_gate does not match', async () => {
    const nodes: WorkflowNode[] = [
      makeNode('t', 'transform_set', 'Input', { mode: 'template', template: 'STATUS: FAIL' }),
      makeNode('f', 'filter_gate', 'Gate', { operator: 'contains', value: 'OK' }),
      makeNode('after', 'transform_set', 'After', { mode: 'template', template: 'SHOULD_NOT_RUN' }),
    ];
    const connections: WorkflowConnection[] = [
      { id: 'c1', fromNodeId: 't', fromPortId: 'out', toNodeId: 'f', toPortId: 'in' },
      { id: 'c2', fromNodeId: 'f', fromPortId: 'out', toNodeId: 'after', toPortId: 'in' },
    ];

    const res = await runWorkflowDagWaves({ db, workflowId: 'wf-filter', nodes, connections });
    expect(res.status).toBe('completed');
    expect(res.nodeStates.f.status).toBe('filtered');
    expect(res.nodeStates.after.status).toBe('skipped');
  });
});
