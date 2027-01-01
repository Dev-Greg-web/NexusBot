import type { IncomingMessage, ServerResponse } from 'node:http';
import { fetchAntigravityModels, getAntigravityStatus, testAntigravityConnection } from '../../../shared/providers/antigravity.ts';
import { fetchGeminiModels, testGeminiConnection } from '../../../shared/providers/gemini.ts';
import { clearGroqModelsCache, fetchGroqModels, testGroqConnection } from '../../../shared/providers/groq.ts';
import { fetchOllamaModels, getOllamaStatus, testOllamaConnection } from '../../../shared/providers/ollama.ts';
import { deduplicatePreviewModels, isDeprecatedModel } from '../../../shared/providers/deprecatedModels.ts';
import { fetchOpenRouterModels, testOpenRouterConnection } from '../../../shared/providers/openrouter.ts';
import { deleteSecret, getSecret, getSecretMeta, setSecret, withVaultLock } from '../../../shared/security/secrets.ts';
import { updateModelCatalogCache } from '../../../modules/tasks/modelCapabilities.ts';
import { clearAgyCooldown, getAgyQuotaStatus, updateAgyQuotaSettings } from '../../../modules/router/agyQuotaTracker.ts';
import type { CatalogModel, ProviderId, ProviderStatus, SecretProviderId } from '../../../shared/contracts/types.ts';
import { handleCustomProviderRoutes } from './customProviderRoutes.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

const isProviderId = (v: string): v is ProviderId =>
  v === 'gemini' || v === 'groq' || v === 'openrouter' || v === 'antigravity' || v === 'ollama';

const isSecretProviderId = (v: string): v is SecretProviderId =>
  v === 'gemini' || v === 'groq' || v === 'openrouter';

export async function buildProvidersStatus(): Promise<ProviderStatus[]> {
  const g = getSecretMeta('gemini');
  const gq = getSecretMeta('groq');
  const o = getSecretMeta('openrouter');
  const [agy, ollama] = await Promise.all([getAntigravityStatus(), getOllamaStatus()]);
  return [
    {
      id: 'gemini',
      name: 'Google Gemini',
      authMethod: 'API Key (Encrypted Backend Vault)',
      status: g.configured ? 'connected' : 'not_connected',
      configured: g.configured,
      source: g.source,
      last4: g.last4,
      message: g.configured
        ? `Key configured in ${g.source === 'env' ? 'environment' : 'local encrypted vault'} (live API reachability not probed on status read).`
        : 'Add your Google AI Studio API key to connect.',
    },
    {
      id: 'groq',
      name: 'Groq (Free API)',
      authMethod: 'API Key (console.groq.com)',
      status: gq.configured ? 'connected' : 'not_connected',
      configured: gq.configured,
      source: gq.source,
      last4: gq.last4,
      message: gq.configured
        ? `Key configured in ${gq.source === 'env' ? 'environment' : 'local encrypted vault'} (ultra-fast free fallback).`
        : 'Dodaj darmowy klucz z console.groq.com, aby włączyć szybki fallback Free Pool.',
    },
    {
      id: 'openrouter',
      name: 'OpenRouter',
      authMethod: 'API Key (Encrypted Backend Vault)',
      status: o.configured ? 'connected' : 'not_connected',
      configured: o.configured,
      source: o.source,
      last4: o.last4,
      message: o.configured
        ? `Key configured in ${o.source === 'env' ? 'environment' : 'local encrypted vault'} (live API reachability not probed on status read).`
        : 'Add your OpenRouter API key to fetch models and enable Free Pool.',
    },
    agy,
    ollama,
  ];
}

export async function handleProviderRoutes(
  method: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (await handleCustomProviderRoutes(method, path, req, res, readJsonBody, sendJson)) return true;
  if (method === 'GET' && path === '/api/providers/status') {
    sendJson(res, 200, { providers: await buildProvidersStatus() });
    return true;
  }

  if (method === 'GET' && path === '/api/providers/agy/quota') {
    sendJson(res, 200, getAgyQuotaStatus());
    return true;
  }
  if (method === 'PUT' && path === '/api/providers/agy/quota') {
    const body = await readJsonBody(req);
    sendJson(res, 200, updateAgyQuotaSettings(body));
    return true;
  }
  if (method === 'POST' && path === '/api/providers/agy/cooldown/clear') {
    sendJson(res, 200, clearAgyCooldown());
    return true;
  }

  const connectMatch = path.match(/^\/api\/providers\/([^/]+)\/connect$/);
  if (method === 'POST' && connectMatch) {
    const id = connectMatch[1];
    if (!isSecretProviderId(id)) {
      sendJson(res, 400, { error: 'This provider does not use API key storage.' });
      return true;
    }
    const b = await readJsonBody(req);
    const apiKey = typeof b.apiKey === 'string' ? b.apiKey.trim() : '';
    if (apiKey.length < 8) {
      sendJson(res, 400, { error: 'Please provide a valid API key.' });
      return true;
    }
    const testResult = id === 'gemini'
      ? await testGeminiConnection(apiKey)
      : id === 'groq'
        ? await testGroqConnection(apiKey)
        : await testOpenRouterConnection(apiKey);
    if (!testResult.ok) {
      sendJson(res, 401, { error: testResult.message, testResult });
      return true;
    }
    await withVaultLock(() => { setSecret(id, apiKey); });
    if (id === 'groq') clearGroqModelsCache();
    sendJson(res, 200, { ok: true, testResult, providers: await buildProvidersStatus() });
    return true;
  }

  const deleteMatch = path.match(/^\/api\/providers\/([^/]+)$/);
  if (method === 'DELETE' && deleteMatch) {
    const id = deleteMatch[1];
    if (!isSecretProviderId(id)) {
      sendJson(res, 400, { error: 'This provider cannot be disconnected here.' });
      return true;
    }
    await withVaultLock(() => { deleteSecret(id); });
    if (id === 'groq') clearGroqModelsCache();
    sendJson(res, 200, { ok: true, providers: await buildProvidersStatus() });
    return true;
  }

  const testMatch = path.match(/^\/api\/providers\/([^/]+)\/test$/);
  if (method === 'POST' && testMatch) {
    const id = testMatch[1];
    if (!isProviderId(id)) {
      sendJson(res, 404, { error: 'Unknown provider.' });
      return true;
    }
    if (id === 'antigravity') { sendJson(res, 200, await testAntigravityConnection()); return true; }
    if (id === 'ollama') { sendJson(res, 200, await testOllamaConnection()); return true; }
    const body = await readJsonBody(req);
    const keyToUse = (typeof body.apiKey === 'string' ? body.apiKey.trim() : '') || getSecret(id);
    if (!keyToUse) {
      sendJson(res, 400, { ok: false, message: 'No API key configured for this provider.', latencyMs: 0 });
      return true;
    }
    sendJson(
      res,
      200,
      id === 'gemini'
        ? await testGeminiConnection(keyToUse)
        : id === 'groq'
          ? await testGroqConnection(keyToUse)
          : await testOpenRouterConnection(keyToUse),
    );
    return true;
  }

  if (method === 'GET' && path === '/api/models') {
    const models: CatalogModel[] = [];
    const errors: Record<string, string> = {};
    const geminiKey = getSecret('gemini');
    if (geminiKey) {
      try { models.push(...(await fetchGeminiModels(geminiKey))); }
      catch (e) { errors.gemini = e instanceof Error ? e.message : 'Failed to fetch Gemini models.'; }
    }
    const groqKey = getSecret('groq');
    if (groqKey) {
      try { models.push(...(await fetchGroqModels(groqKey))); }
      catch (e) { errors.groq = e instanceof Error ? e.message : 'Failed to fetch Groq models.'; }
    }
    const openRouterKey = getSecret('openrouter');
    if (openRouterKey) {
      try { models.push(...(await fetchOpenRouterModels(openRouterKey))); }
      catch (e) { errors.openrouter = e instanceof Error ? e.message : 'Failed to fetch OpenRouter models.'; }
    }
    try { models.push(...(await fetchAntigravityModels())); } catch { /* agy CLI unavailable */ }
    try { models.push(...(await fetchOllamaModels())); } catch { /* ollama offline */ }
    const activeModels = deduplicatePreviewModels(
      models.filter((m) => !isDeprecatedModel(m.id, { displayName: m.displayName })),
    );
    updateModelCatalogCache(activeModels);
    sendJson(res, 200, { models: activeModels, errors });
    return true;
  }

  return false;
}
