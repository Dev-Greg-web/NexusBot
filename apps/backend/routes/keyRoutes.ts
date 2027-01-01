import type { IncomingMessage, ServerResponse } from 'node:http';
import { testAntigravityConnection } from '../../../shared/providers/antigravity.ts';
import { testGeminiConnection } from '../../../shared/providers/gemini.ts';
import { testGroqConnection } from '../../../shared/providers/groq.ts';
import { testOllamaConnection } from '../../../shared/providers/ollama.ts';
import { testOpenRouterConnection } from '../../../shared/providers/openrouter.ts';
import { importEnvKeys } from '../../../shared/security/envKeyImporter.ts';
import { clearKeyCooldown } from '../../../shared/security/keyRotation.ts';
import {
  addApiKey,
  deleteApiKey,
  getKeyValueById,
  listKeysMeta,
  updateApiKeyMeta,
  withVaultLock,
} from '../../../shared/security/secrets.ts';
import type { ProviderId, ProviderStatus } from '../../../shared/contracts/types.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

function isValidProvider(id: string): id is ProviderId {
  return id === 'gemini' || id === 'groq' || id === 'openrouter' || id === 'antigravity' || id === 'ollama';
}

export async function handleKeyRoutes(
  method: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
  buildProvidersStatus: () => Promise<ProviderStatus[]>,
): Promise<boolean> {
  if (method === 'POST' && path === '/api/providers/import-env') {
    const body = await readJsonBody(req);
    const content = typeof body.content === 'string' ? body.content : '';
    if (!content.trim()) {
      sendJson(res, 400, { error: 'Brak zawartości pliku .env do zaimportowania.' });
      return true;
    }
    if (content.length > 100_000) {
      sendJson(res, 400, { error: 'Plik .env jest za duży (maks. 100 KB).' });
      return true;
    }
    const dryRun = body.dryRun !== false;
    const result = await importEnvKeys(content, { dryRun });
    const providers = dryRun ? undefined : await buildProvidersStatus();
    sendJson(res, 200, providers ? { ...result, providers } : result);
    return true;
  }

  const listMatch = path.match(/^\/api\/providers\/([^/]+)\/keys$/);
  if (listMatch) {
    const provider = listMatch[1];
    if (!isValidProvider(provider)) { sendJson(res, 404, { error: 'Unknown provider.' }); return true; }

    if (method === 'GET') {
      sendJson(res, 200, { keys: listKeysMeta(provider) });
      return true;
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
      const label = typeof body.label === 'string' ? body.label.trim() : '';
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
      if (apiKey.length < 4) { sendJson(res, 400, { error: 'Please provide a valid API key or account token.' }); return true; }
      const key = await withVaultLock(() => addApiKey(provider, label, apiKey));
      sendJson(res, 201, { ok: true, key, keys: listKeysMeta(provider), providers: await buildProvidersStatus() });
      return true;
    }
    return false;
  }

  const testMatch = path.match(/^\/api\/providers\/([^/]+)\/keys\/([^/]+)\/test$/);
  if (method === 'POST' && testMatch) {
    const [, provider, keyId] = testMatch;
    if (!isValidProvider(provider)) { sendJson(res, 404, { error: 'Unknown provider.' }); return true; }
    if (provider === 'antigravity' || provider === 'ollama') {
      const result = provider === 'ollama' ? await testOllamaConnection() : await testAntigravityConnection();
      await withVaultLock(() => updateApiKeyMeta(provider, keyId, { status: result.ok ? 'active' : 'invalid', lastError: result.ok ? null : result.message }));
      sendJson(res, 200, { ...result, keys: listKeysMeta(provider) });
      return true;
    }
    const raw = getKeyValueById(provider, keyId);
    if (!raw) { sendJson(res, 404, { ok: false, message: 'Key not found.', latencyMs: 0 }); return true; }
    const result = provider === 'gemini'
      ? await testGeminiConnection(raw)
      : provider === 'groq'
        ? await testGroqConnection(raw)
        : await testOpenRouterConnection(raw);
    await withVaultLock(() => updateApiKeyMeta(provider, keyId, {
      status: result.ok ? 'active' : 'invalid',
      cooldownUntil: null,
      lastError: result.ok ? null : result.message.slice(0, 140),
    }));
    sendJson(res, 200, { ...result, keys: listKeysMeta(provider) });
    return true;
  }

  const cooldownClearMatch = path.match(/^\/api\/providers\/([^/]+)\/keys\/([^/]+)\/cooldown\/clear$/);
  if (method === 'POST' && cooldownClearMatch) {
    const [, provider, keyId] = cooldownClearMatch;
    if (!isValidProvider(provider)) { sendJson(res, 404, { error: 'Unknown provider.' }); return true; }
    await withVaultLock(() => clearKeyCooldown(provider, keyId));
    sendJson(res, 200, { ok: true, keys: listKeysMeta(provider), providers: await buildProvidersStatus() });
    return true;
  }

  const itemMatch = path.match(/^\/api\/providers\/([^/]+)\/keys\/([^/]+)$/);
  if (itemMatch) {
    const [, provider, keyId] = itemMatch;
    if (!isValidProvider(provider)) { sendJson(res, 404, { error: 'Unknown provider.' }); return true; }
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const keys = await withVaultLock(() => updateApiKeyMeta(provider, keyId, {
        label: typeof body.label === 'string' ? body.label : undefined,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        priority: typeof body.priority === 'number' ? body.priority : undefined,
      }));
      sendJson(res, 200, { ok: true, keys, providers: await buildProvidersStatus() });
      return true;
    }
    if (method === 'DELETE') {
      const keys = await withVaultLock(() => deleteApiKey(provider, keyId));
      sendJson(res, 200, { ok: true, keys, providers: await buildProvidersStatus() });
      return true;
    }
    return false;
  }

  return false;
}

