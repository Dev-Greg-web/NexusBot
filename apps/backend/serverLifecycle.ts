import type { Server } from 'node:http';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { closePostgresPool, initCloudDatabaseIfNeeded, isCloudPostgresActive } from '../../shared/database/cloud/cloudDatabase.ts';
import { closeDatabase, getDatabase } from '../../shared/database/db/connection.ts';
import { recoverStaleWorkingAgents, startActivityWatchdog, stopActivityWatchdog } from '../../shared/event-hub/activityWatchdog.ts';
import { shutdownComputerUse } from '../../modules/computer-use/computerUseService.ts';
import { liveSessionManager } from '../../modules/nexus-live/liveSessionManager.ts';
import type { LiveWsServerHandle } from '../../modules/nexus-live/liveWsServer.ts';
import { startProactiveCoordinator, stopProactiveCoordinator } from '../../modules/proactive/proactiveCoordinator.ts';
import { startScheduler, stopScheduler } from '../../modules/scheduler/scheduler.ts';
import { SqliteTaskRepository } from '../../modules/tasks/sqliteTaskRepo.ts';
import { startTaskWorker, stopTaskWorker } from '../../modules/tasks/taskWorker.ts';

export async function startBackendRuntime(): Promise<void> {
  const cfg = getRuntimeConfig();
  if (isCloudPostgresActive()) {
    try {
      const mig = await initCloudDatabaseIfNeeded();
      console.log(`[nexus-api] Neon PostgreSQL ready (schemaVersion=${mig.schemaVersion}, applied=${mig.applied?.length ?? 0})`);
    } catch (err) {
      console.error('[nexus-api] Cloud PostgreSQL migration failed:', err instanceof Error ? err.message : String(err));
      throw err;
    }
  } else {
    const recovered = recoverStaleWorkingAgents();
    if (recovered > 0) console.log(`[nexus-api] Cleared ${recovered} stale WORKING agent(s)`);
    try {
      const paused = new SqliteTaskRepository(getDatabase()).pauseStaleDesktopTasks();
      if (paused > 0) console.log(`[nexus-api] Paused ${paused} stale desktop task(s) on restart`);
    } catch (err) {
      console.warn('[nexus-api] Failed to pause stale tasks on restart:', err instanceof Error ? err.message : String(err));
    }
  }

  startActivityWatchdog();
  startProactiveCoordinator();
  startTaskWorker();
  startScheduler();

  if (cfg.isCloud) {
    console.log('[nexus-api] Cloud background services started (scheduler, proactive, worker, watchdog)');
  }
}

export function attachGracefulShutdown(
  srv: Server,
  getWsHandle: () => LiveWsServerHandle | undefined,
  deleteWsHandle: () => void,
): void {
  let shuttingDown = false;
  const gracefulShutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const safetyTimer = setTimeout(() => process.exit(0), 5000);
    if (typeof safetyTimer.unref === 'function') safetyTimer.unref();

    stopProactiveCoordinator();
    stopActivityWatchdog();
    stopScheduler();
    stopTaskWorker();

    const wsHandle = getWsHandle();
    if (wsHandle) {
      try { await wsHandle.close(); } catch { /* ignore */ }
      deleteWsHandle();
    }
    try { liveSessionManager.stop('server_shutdown'); } catch { /* ignore */ }

    if (getRuntimeConfig().capabilities.desktopControlEnabled) {
      try {
        await Promise.race([
          shutdownComputerUse(),
          new Promise<void>((resolve) => setTimeout(resolve, 3000)),
        ]);
      } catch {
        // Best-effort teardown during shutdown
      }
    }

    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
    });

    if (isCloudPostgresActive()) {
      await closePostgresPool();
    }
    closeDatabase();
    clearTimeout(safetyTimer);
    process.exit(0);
  };

  process.once('SIGINT', () => { void gracefulShutdown(); });
  process.once('SIGTERM', () => { void gracefulShutdown(); });
}
