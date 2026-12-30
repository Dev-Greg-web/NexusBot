import type { DatabaseSync } from 'node:sqlite';
import { createOrchestrationPlan } from '../orchestrator/orchestrationEngine.ts';
import { renderWorkflowVariables, WorkflowRepository } from './workflowRepo.ts';
import type { WorkflowRunResult } from './workflowTypes.ts';

export function runWorkflowTemplate(
  db: DatabaseSync,
  templateId: string,
  variables: Record<string, string> = {},
): WorkflowRunResult {
  const repo = new WorkflowRepository(db);
  const template = repo.getById(templateId);
  if (!template) throw new Error(`Workflow template "${templateId}" not found.`);
  if (template.steps.length === 0) throw new Error(`Workflow template "${template.name}" has no steps.`);

  for (const v of template.variables) {
    if (!(v in variables)) {
      throw new Error(`Missing required workflow variable: "${v}".`);
    }
  }

  const userPrompt = renderWorkflowVariables(template.name, variables);
  const steps = template.steps.map((step) => ({
    key: step.key,
    prompt: renderWorkflowVariables(step.prompt, variables),
    agentId: step.agentId || undefined,
    dependsOnKeys: step.dependsOnKeys,
    requiredCapabilities: step.requiredCapabilities,
    parallelSafe: step.parallelSafe,
  }));

  const { plan, rootTask, childTasks } = createOrchestrationPlan(db, { userPrompt, steps });
  repo.update(template.id, { lastRunPlanId: plan.id, lastRunAt: new Date().toISOString() });

  return {
    planId: plan.id,
    rootTaskId: rootTask.id,
    childTaskIds: childTasks.map((t) => t.id),
  };
}
