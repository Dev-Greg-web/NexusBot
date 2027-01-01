import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';
import { loadDotEnvFile, validateStartupEnv } from '../../shared/config/loadEnv.ts';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { isCloudPostgresActive, pingPostgres } from '../../shared/database/cloud/cloudDatabase.ts';
import { PgUsageRepository } from '../../shared/database/cloud/pgMediaUsageRepos.ts';
import { getDatabase, getJournalMode, initDatabase } from '../../shared/database/db/connection.ts';
import { getSchemaVersion } from '../../shared/database/db/migrations.ts';
import { migrateDeprecatedModels } from '../../shared/database/db/migrateDeprecatedModels.ts';
import { SqliteUsageRepository } from '../../shared/database/repositories/sqliteUsageRepo.ts';
import { createObjectStorage } from '../../shared/storage/objectStorage.ts';
import { applyCloudCors, authorizeCloudRequest, issueCloudSession, revokeCloudSession, verifyCloudAdminPassword } from '../../shared/security/cloudAuth.ts';
import { getOrCreateCompanionToken } from '../../shared/security/companionAuth.ts';
import { redactSecrets } from '../../shared/security/secretRedaction.ts';
import { authorizeReadRequest, authorizeStateChangingRequest, issueLocalSession, revokeLocalSession } from '../../shared/security/sessionAuth.ts';
import { ensureStarterBots } from '../../modules/agents/starterBots.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { ensureGoogleFlowConnector } from '../../modules/connectors/seedGoogleFlow.ts';
import { ensureMcpConnectors } from '../../modules/connectors/seedMcpConnectors.ts';
import { MediaVaultRepository } from '../../modules/media/vault/mediaVaultRepo.ts';
import { liveSessionManager } from '../../modules/nexus-live/liveSessionManager.ts';
import { attachLiveWsServer, type LiveWsServerHandle } from '../../modules/nexus-live/liveWsServer.ts';
import { handleLiveWsClientDisconnected, handleLiveWsMessage } from '../../modules/nexus-live/liveWsBridge.ts';
import { clearFallbackHistory, getActiveCooldowns, getFallbackHistory, getRouterSettings, updateRouterSettings } from '../../modules/router/routerState.ts';
import { isSchedulerRunning } from '../../modules/scheduler/scheduler.ts';
import { isTaskWorkerRunning } from '../../modules/tasks/taskWorker.ts';
import { ensureStarterWorkspaces } from '../../modules/workspaces/workspaceRepo.ts';
import { handleApprovalRoutes } from '../../modules/approvals/approvalRoutes.ts';
import { handleConnectorRoutes } from '../../modules/connectors/connectorRoutes.ts';
import { handleDevSupervisorRoutes } from '../../modules/dev-supervisor/devSupervisorRoutes.ts';
import { handleLearningRoutes } from '../../modules/learning/learningRoutes.ts';
import { handlePersistentMissionRoutes } from '../../modules/missions/persistentMissionRoutes.ts';
import { handleMediaGenRoutes } from '../../modules/media/generation/mediaGenRoutes.ts';
import { handleMediaVaultRoutes } from '../../modules/media/vault/mediaVaultRoutes.ts';
import { handleMotionStudioRoutes } from '../../modules/motion-studio/motionStudioRoutes.ts';
import { handleLiveRoutes } from '../../modules/nexus-live/liveRoutes.ts';
import { handleWorkflowRoutes } from '../../modules/workflows/workflowRoutes.ts';
import { handleWorkflowScheduleRoutes } from '../../modules/workflows/workflowScheduleRoutes.ts';
import { handleWorkspaceRoutes } from '../../modules/workspaces/workspaceRoutes.ts';
import { handleAppMetaRoutes, getAppVersion } from './routes/appMetaRoutes.ts';
import { handleChatCompactionRoutes } from './routes/chatCompactionRoutes.ts';
import { handleArtifactRoutes } from './routes/artifactRoutes.ts';
import { handleChat } from './routes/chatRoute.ts';
import { handleCompanionRoutes } from './routes/companionRoutes.ts';
import { handleComputerUseRoutes } from './routes/computerUseRoutes.ts';
import { handleDurableRoutes } from './routes/durableRoutes.ts';
import { handleIntegrationsRoutes } from './routes/integrationsRoutes.ts';
import { handleIntegrationsStatusRoutes } from './routes/integrationsStatusRoutes.ts';
import { handleKeyRoutes } from './routes/keyRoutes.ts';
import { handleMemoryRoutes } from './routes/memoryRoutes.ts';
import { handleOrchestrationRoutes } from './routes/orchestrationRoutes.ts';
import { handleProactivePulseRoutes } from './routes/proactivePulseRoutes.ts';
import { handleProactiveRoutes } from './routes/proactiveRoutes.ts';
import { buildProvidersStatus, handleProviderRoutes } from './routes/providerRoutes.ts';
import { handleSkillRoutes } from './routes/skillRoutes.ts';
import { handleSystemDialogRoutes } from './routes/systemDialogRoutes.ts';
import { handleTaskRoutes } from './routes/taskRoutes.ts';
import { buildExtendedUsageSummary } from './routes/usageSummaryHelper.ts';
import { createExpensiveRequestLimiter, createLoginRateLimiter, getClientIp, HttpBodyError, isAllowedLocalRequest, isExpensiveRoute, readJsonBody, sendJson } from './httpSecurity.ts';
import { attachGracefulShutdown, startBackendRuntime } from './serverLifecycle.ts';
import { tryServeStaticFrontend } from './staticAssets.ts';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const loginLimiter = createLoginRateLimiter({ maxAttempts: 8, windowMs: 15 * 60_000, lockMs: 15 * 60_000 });
const expensiveLimiter = createExpensiveRequestLimiter({ maxPerWindow: 30, windowMs: 60_000, maxConcurrent: 4 });

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const cfg = getRuntimeConfig();
  const url = new URL(req.url ?? '/', `http://${cfg.host}:${cfg.port}`);
  const method = req.method ?? 'GET';
  const path = url.pathname;

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (cfg.isCloud) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Content-Security-Policy', "default-src 'self' https: data: blob:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: blob: https:; connect-src 'self' https: wss:; frame-ancestors 'self';");
  }
  if (cfg.isCloud) {
    const cors = applyCloudCors(req, res, cfg);
    if (!cors.ok) { sendJson(res, cors.status, { error: cors.error }); return; }
    if (cors.preflightHandled) return;
  } else {
    const localCheck = isAllowedLocalRequest(req, path);
    if (!localCheck.ok) { sendJson(res, 403, { error: localCheck.error }); return; }
  }

  if ((method === 'GET' || method === 'HEAD') && !path.startsWith('/api/') && (cfg.isCloud || process.env.NEXUS_SERVE_STATIC === '1') && tryServeStaticFrontend(path, res, method)) return;

  if (method === 'GET' && path === '/api/health') {
    if (cfg.isCloud) {
      sendJson(res, 200, { ok: true, service: 'nexus-cloud', mode: 'cloud', version: getAppVersion(), uptimeSec: Math.floor(process.uptime()), timestamp: new Date().toISOString(), worker: { running: isTaskWorkerRunning() }, scheduler: { running: isSchedulerRunning() } });
      return;
    }
    const db = getDatabase();
    const cu = computerUseService.getStatus();
    sendJson(res, 200, {
      ok: true, service: 'nexus-local-proxy', version: getAppVersion(),
      db: { ok: true, schemaVersion: getSchemaVersion(db), journalMode: getJournalMode(db) },
      worker: { running: isTaskWorkerRunning() }, scheduler: { running: isSchedulerRunning() },
      computerUse: { installed: cu.installed, running: cu.running, connected: cu.connected, toolCount: cu.toolCount, emergencyStopped: cu.emergencyStopped },
    });
    return;
  }
  if (method === 'POST' && path === '/api/auth/login') {
    const ip = getClientIp(req);
    const limit = loginLimiter.check(ip);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      sendJson(res, 429, { ok: false, error: 'Too many failed login attempts. Try again later.' });
      return;
    }
    const body = await readJsonBody(req);
    if (!cfg.isCloud) { loginLimiter.reset(ip); sendJson(res, 200, issueLocalSession(res)); return; }
    if (!verifyCloudAdminPassword(typeof body.password === 'string' ? body.password : '')) {
      loginLimiter.recordFailure(ip);
      sendJson(res, 401, { ok: false, error: 'Invalid credentials.' });
      return;
    }
    loginLimiter.reset(ip);
    sendJson(res, 200, issueCloudSession(req, res));
    return;
  }
  if (path === '/api/auth/session') {
    if (cfg.isCloud) {
      if (authorizeCloudRequest(req).ok) { sendJson(res, 200, { ok: true, mode: 'cloud', authenticated: true }); return; }
      sendJson(res, 403, { error: 'Local session bootstrap is disabled in cloud mode. Use POST /api/auth/login.' });
      return;
    }
    if (method !== 'POST') { res.setHeader('Allow', 'POST'); sendJson(res, 405, { error: 'Method not allowed. Use POST /api/auth/session.' }); return; }
    sendJson(res, 200, issueLocalSession(res));
    return;
  }
  if (method === 'POST' && path === '/api/auth/logout') {
    if (cfg.isCloud) revokeCloudSession(req, res); else revokeLocalSession(req, res);
    sendJson(res, 200, { ok: true });
    return;
  }
  if (path === '/api/cron/tick' && method === 'POST') { await handleProactivePulseRoutes(method, path, req, res, readJsonBody, sendJson); return; }
  if (method === 'GET' && path === '/api/integrations/oauth/callback') {
    await handleIntegrationsRoutes(method, path, req, res, sendJson, readJsonBody);
    return;
  }

  if (cfg.isCloud) {
    const cloudAuth = authorizeCloudRequest(req);
    if (!cloudAuth.ok) { sendJson(res, cloudAuth.status, { error: cloudAuth.error }); return; }
  } else if (STATE_CHANGING_METHODS.has(method.toUpperCase())) {
    const auth = authorizeStateChangingRequest(req);
    if (!auth.ok) { sendJson(res, auth.status, { error: auth.error }); return; }
  } else {
    const readAuth = authorizeReadRequest(req);
    if (!readAuth.ok) { sendJson(res, readAuth.status, { error: readAuth.error }); return; }
  }

  if (method === 'GET' && path === '/api/health/deep') {
    const postgres = isCloudPostgresActive() ? await pingPostgres() : { ok: true, skipped: true };
    const storage = createObjectStorage();
    const r2 = storage.headBucket ? await storage.headBucket() : { ok: true, provider: storage.provider, skipped: storage.provider === 'local' };
    const allOk = postgres.ok && r2.ok;
    sendJson(res, allOk ? 200 : 503, { ok: allOk, mode: cfg.mode, postgres, storage: { provider: storage.provider, ...r2 } });
    return;
  }

  let releaseExpensive: (() => void) | null = null;
  if (isExpensiveRoute(method, path)) {
    const slot = expensiveLimiter.acquire(getClientIp(req));
    if (!slot.allowed) { res.setHeader('Retry-After', String(slot.retryAfterSec)); sendJson(res, 429, { error: slot.reason }); return; }
    releaseExpensive = slot.release;
  }
  try { await dispatchAuthenticatedRoutes(method, path, req, res, url); } finally { releaseExpensive?.(); }
}

async function dispatchAuthenticatedRoutes(method: string, path: string, req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {

  if (await handleAppMetaRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleChatCompactionRoutes(method, path, req, res, readJsonBody, sendJson, url.searchParams)) return;
  if (await handleProviderRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleKeyRoutes(method, path, req, res, readJsonBody, sendJson, buildProvidersStatus)) return;
  if (method === 'GET' && path === '/api/router/settings') { sendJson(res, 200, { settings: getRouterSettings(), cooldowns: getActiveCooldowns() }); return; }
  if (method === 'PUT' && path === '/api/router/settings') { sendJson(res, 200, { settings: updateRouterSettings(await readJsonBody(req)) }); return; }
  if (method === 'GET' && path === '/api/router/history') { sendJson(res, 200, { history: getFallbackHistory() }); return; }
  if (method === 'DELETE' && path === '/api/router/history') { clearFallbackHistory(); sendJson(res, 200, { ok: true, history: [] }); return; }
  if (method === 'GET' && path === '/api/usage/summary') {
    if (isCloudPostgresActive()) { sendJson(res, 200, await new PgUsageRepository().getSummary()); return; }
    sendJson(res, 200, buildExtendedUsageSummary(getDatabase()));
    return;
  }
  if (method === 'GET' && path === '/api/usage/ledger') {
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const safeLimit = Number.isFinite(limit) ? limit : 50;
    if (isCloudPostgresActive()) { sendJson(res, 200, { entries: await new PgUsageRepository().listLedger(safeLimit) }); return; }
    sendJson(res, 200, { entries: new SqliteUsageRepository(getDatabase()).listLedger(safeLimit) });
    return;
  }
  if (method === 'POST' && path === '/api/chat') { await handleChat(req, res, await readJsonBody(req)); return; }
  if (await handleOrchestrationRoutes(method, path, req, res, readJsonBody, sendJson, url.searchParams)) return;
  if (await handleMemoryRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleMediaVaultRoutes(method, path, req, res, readJsonBody, sendJson, url.searchParams)) return;
  if (await handleLearningRoutes(method, path, req, res, readJsonBody, sendJson, url.searchParams)) return;
  if (await handleConnectorRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleSkillRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleIntegrationsStatusRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleWorkflowScheduleRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handlePersistentMissionRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleWorkflowRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleSystemDialogRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleArtifactRoutes(req, res, path, readJsonBody, sendJson)) return;
  if (await handleApprovalRoutes(method, path, req, res, readJsonBody, sendJson, url.searchParams)) return;
  if (await handleWorkspaceRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleProactivePulseRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleMediaGenRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleMotionStudioRoutes(method, path, req, res, readJsonBody, sendJson, url.searchParams)) return;
  if (await handleDevSupervisorRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleDurableRoutes(method, path, req, res, readJsonBody, sendJson, url.searchParams)) return;
  if (await handleTaskRoutes(method, path, req, res, readJsonBody, sendJson, url.searchParams)) return;
  if (await handleProactiveRoutes(method, path, req, res, readJsonBody, sendJson, url.searchParams)) return;
  if (await handleComputerUseRoutes(method, path, req, res, readJsonBody, sendJson, url.searchParams)) return;
  if (await handleLiveRoutes(method, path, req, res, readJsonBody, sendJson)) return;
  if (await handleCompanionRoutes(method, path, req, res, readJsonBody, sendJson, url.searchParams)) return;
  sendJson(res, 404, { error: 'Not found' });
}

const liveWsHandles = new WeakMap<Server, LiveWsServerHandle>();

export function createAppServer(dbPath?: string): Server {
  const cfg = getRuntimeConfig();
  if (!isCloudPostgresActive()) {
    initDatabase(dbPath);
    migrateDeprecatedModels(getDatabase());
    new MediaVaultRepository(getDatabase()).deduplicateByPath();
    ensureGoogleFlowConnector(getDatabase());
    ensureMcpConnectors(getDatabase());
    ensureStarterBots(getDatabase());
    ensureStarterWorkspaces(getDatabase());
  }
  getOrCreateCompanionToken();
  const server = createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      const status = err instanceof HttpBodyError ? err.status : 500;
      const rawMessage = err instanceof Error ? err.message : 'Internal server error';
      if (status >= 500) { console.error('[nexus-api] Request error:', redactSecrets(rawMessage)); if (!res.headersSent) sendJson(res, status, { error: 'Internal server error' }); return; }
      if (!res.headersSent) sendJson(res, status, { error: rawMessage });
    });
  });
  const wsHandle = attachLiveWsServer({
    server,
    onMessage: (msg, ws) => handleLiveWsMessage({ msg, ws, manager: liveSessionManager, broadcast: (payload) => wsHandle.broadcast(payload) }),
    onClose: (_ws, remaining) => handleLiveWsClientDisconnected(remaining),
  });
  liveWsHandles.set(server, wsHandle);
  if (cfg.isCloud) {
    console.log('[nexus-api] Running in CLOUD mode (host=0.0.0.0, desktop features disabled)');
  }
  return server;
}

const isEntrypoint = Boolean(process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url);
if (isEntrypoint && process.env.NEXUS_NO_LISTEN !== '1') {
  process.on('unhandledRejection', (reason) => {
    const msg = reason instanceof Error ? reason.message : String(reason);
    console.error('[nexus-api] unhandledRejection:', redactSecrets(msg));
  });
  process.on('uncaughtException', (err) => {
    console.error('[nexus-api] uncaughtException:', redactSecrets(err.message));
  });
  loadDotEnvFile();
  try { validateStartupEnv(); } catch (err) {
    console.error('[nexus-api] Startup env validation failed:', redactSecrets(err instanceof Error ? err.message : String(err)));
    process.exit(1);
  }
  const cfg = getRuntimeConfig();
  const srv = createAppServer();
  void startBackendRuntime()
    .then(() => {
      attachGracefulShutdown(srv, () => liveWsHandles.get(srv), () => { liveWsHandles.delete(srv); });
      srv.listen(cfg.port, cfg.host, () => {
        console.log(`[nexus-api] Listening on http://${cfg.host}:${cfg.port} (mode=${cfg.mode})`);
      });
    })
    .catch((err) => {
      console.error('[nexus-api] Startup failed:', err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
