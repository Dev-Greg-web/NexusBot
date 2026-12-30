export interface TrackedTab {
  targetId: string;
  url: string;
  title: string;
  taskId?: string;
  pinned?: boolean;
  appKey?: string;
  updatedAt: number;
}

export class ChromeTabRegistry {
  private tabs = new Map<string, TrackedTab>();
  private taskToTarget = new Map<string, string>();
  private targetQueues = new Map<string, Promise<unknown>>();
  private snapshotUrls: string[] = [];

  registerTab(input: {
    targetId: string;
    url: string;
    title?: string;
    taskId?: string;
    pinned?: boolean;
    appKey?: string;
  }): TrackedTab {
    const existing = this.tabs.get(input.targetId);
    const tab: TrackedTab = {
      targetId: input.targetId,
      url: input.url,
      title: input.title ?? existing?.title ?? '',
      taskId: input.taskId ?? existing?.taskId,
      pinned: input.pinned ?? existing?.pinned ?? false,
      appKey: input.appKey ?? existing?.appKey,
      updatedAt: Date.now(),
    };
    this.tabs.set(tab.targetId, tab);
    if (tab.taskId) {
      this.taskToTarget.set(tab.taskId, tab.targetId);
    }
    this.refreshSnapshot();
    return tab;
  }

  getTab(targetId: string): TrackedTab | undefined {
    return this.tabs.get(targetId);
  }

  getTabForTask(taskId: string): TrackedTab | undefined {
    const targetId = this.taskToTarget.get(taskId);
    return targetId ? this.tabs.get(targetId) : undefined;
  }

  findByAppKey(appKey: string): TrackedTab | undefined {
    for (const tab of this.tabs.values()) {
      if (tab.appKey === appKey) return tab;
    }
    return undefined;
  }

  findByUrlPrefix(prefix: string): TrackedTab | undefined {
    const lower = prefix.toLowerCase();
    for (const tab of this.tabs.values()) {
      if (tab.url.toLowerCase().startsWith(lower)) return tab;
    }
    return undefined;
  }

  listTabs(): TrackedTab[] {
    return [...this.tabs.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  syncWithTargets(targets: Array<{ id: string; url: string; title: string }>): void {
    const aliveIds = new Set(targets.map((t) => t.id));
    for (const t of targets) {
      const existing = this.tabs.get(t.id);
      this.tabs.set(t.id, {
        targetId: t.id,
        url: t.url,
        title: t.title,
        taskId: existing?.taskId,
        pinned: existing?.pinned ?? false,
        appKey: existing?.appKey,
        updatedAt: existing?.updatedAt ?? Date.now(),
      });
    }
    for (const [id, tab] of this.tabs.entries()) {
      if (!aliveIds.has(id)) {
        if (tab.taskId && this.taskToTarget.get(tab.taskId) === id) {
          this.taskToTarget.delete(tab.taskId);
        }
        this.tabs.delete(id);
      }
    }
    this.refreshSnapshot();
  }

  releaseTask(taskId: string): void {
    const targetId = this.taskToTarget.get(taskId);
    this.taskToTarget.delete(taskId);
    if (!targetId) return;
    const tab = this.tabs.get(targetId);
    if (tab && tab.taskId === taskId) {
      tab.taskId = undefined;
      tab.updatedAt = Date.now();
    }
  }

  removeTab(targetId: string): void {
    const tab = this.tabs.get(targetId);
    if (tab?.taskId && this.taskToTarget.get(tab.taskId) === targetId) {
      this.taskToTarget.delete(tab.taskId);
    }
    this.tabs.delete(targetId);
    this.targetQueues.delete(targetId);
    this.refreshSnapshot();
  }

  async runSerialized<T>(targetId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.targetQueues.get(targetId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.targetQueues.set(targetId, next);
    try {
      return await next;
    } finally {
      if (this.targetQueues.get(targetId) === next) {
        this.targetQueues.delete(targetId);
      }
    }
  }

  getRecoveryUrls(): string[] {
    return [...this.snapshotUrls];
  }

  private refreshSnapshot(): void {
    const urls = [...this.tabs.values()]
      .filter((t) => /^https?:\/\//i.test(t.url))
      .map((t) => t.url);
    this.snapshotUrls = [...new Set(urls)].slice(0, 12);
  }
}
