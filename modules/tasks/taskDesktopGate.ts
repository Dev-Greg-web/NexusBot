import type { DatabaseSync } from 'node:sqlite';
import { agentHasAnyComputerPermission } from '../computer-use/computerUseToolCalls.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import type { TaskRecord } from './taskInterfaces.ts';
import { planToolRouting } from '../tools/universalToolRouter.ts';
import { taskResourceCoordinator } from './taskResourceCoordinator.ts';

export function taskRequiresDesktopResource(db: DatabaseSync, task: TaskRecord): boolean {
  const agent = new SqliteAgentRepository(db).getById(task.agentId);
  if (!agent || !agentHasAnyComputerPermission(agent)) return false;
  return planToolRouting({ text: task.prompt, agent }).requiresComputerUse;
}

export function tryAcquireTaskDesktop(taskId: string): boolean {
  return taskResourceCoordinator.tryAcquire(taskId, ['desktop']);
}

export function releaseTaskDesktop(taskId: string): void {
  taskResourceCoordinator.release(taskId);
}

export function isTaskDesktopHeld(): boolean {
  return taskResourceCoordinator.isResourceHeld('desktop');
}


