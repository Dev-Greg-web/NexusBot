export type TaskResourceKey = 'desktop' | `browser_tab:${string}`;

export class TaskResourceCoordinator {
  private readonly heldByTask = new Map<string, Set<TaskResourceKey>>();

  tryAcquire(taskId: string, resources: TaskResourceKey[]): boolean {
    if (resources.length === 0) return true;
    for (const [otherTask, otherResources] of this.heldByTask.entries()) {
      if (otherTask === taskId) continue;
      for (const r of resources) {
        if (otherResources.has(r)) return false;
      }
    }
    const existing = this.heldByTask.get(taskId) ?? new Set<TaskResourceKey>();
    for (const r of resources) existing.add(r);
    this.heldByTask.set(taskId, existing);
    return true;
  }

  release(taskId: string): void {
    this.heldByTask.delete(taskId);
  }

  isResourceHeld(resource: TaskResourceKey): boolean {
    for (const held of this.heldByTask.values()) {
      if (held.has(resource)) return true;
    }
    return false;
  }
}

export const taskResourceCoordinator = new TaskResourceCoordinator();

export type SlotResourceType = 'heavy_exec' | 'subagent_delegation';

export interface ResourceSlotGateOptions {
  maxSlots?: number;
}

export class ResourceSlotGate {
  private readonly maxSlots: number;
  private activeCount = 0;
  private readonly heldByTask = new Map<string, number>();
  private readonly waitQueue: Array<() => void> = [];

  constructor(options: ResourceSlotGateOptions = {}) {
    const envVal = Number.parseInt(process.env.NEXUS_MAX_EXECUTION_SLOTS ?? '', 10);
    const configured = options.maxSlots ?? (Number.isFinite(envVal) && envVal > 0 ? envVal : 3);
    this.maxSlots = Math.max(1, configured);
  }

  async acquireSlot(taskId: string, resourceType: SlotResourceType): Promise<() => void> {
    // Deadlock guard: if the parent task already holds a slot for subagent delegation,
    // allow nested delegated work without blocking on a slot held by its own parent.
    if (resourceType === 'subagent_delegation' && (this.heldByTask.get(taskId) ?? 0) > 0) {
      let released = false;
      return () => {
        if (released) return;
        released = true;
      };
    }

    if (this.activeCount >= this.maxSlots) {
      await new Promise<void>((resolve) => {
        this.waitQueue.push(resolve);
      });
    }

    this.activeCount += 1;
    this.heldByTask.set(taskId, (this.heldByTask.get(taskId) ?? 0) + 1);

    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeCount = Math.max(0, this.activeCount - 1);
      const current = (this.heldByTask.get(taskId) ?? 1) - 1;
      if (current <= 0) this.heldByTask.delete(taskId);
      else this.heldByTask.set(taskId, current);
      const next = this.waitQueue.shift();
      if (next) next();
    };
  }

  getActiveCount(): number {
    return this.activeCount;
  }

  getMaxSlots(): number {
    return this.maxSlots;
  }
}

export const resourceSlotGate = new ResourceSlotGate();


