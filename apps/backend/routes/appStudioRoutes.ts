import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  addAppStudioVersion,
  createAppStudioProject,
  deleteAppStudioProject,
  extractHtmlBlock,
  getAppStudioProject,
  listAppStudioProjects,
  restoreAppStudioVersion,
} from '../../../modules/app-studio/appStudioStore.ts';
import { APP_STUDIO_TEMPLATES } from '../../../modules/app-studio/appStudioTemplates.ts';
import { verifyInteractiveHtml } from '../../../modules/artifacts/htmlQualityGate.ts';
import { routeChatStream } from '../../../modules/router/router.ts';
import { isCloudPostgresActive } from '../../../shared/database/cloud/cloudDatabase.ts';
import { PgMediaVaultRepository } from '../../../shared/database/cloud/pgMediaUsageRepos.ts';
import { getDatabase } from '../../../shared/database/db/connection.ts';
import { createDefaultStorageAdapter } from '../../../modules/media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../../../modules/media/vault/mediaVaultRepo.ts';

type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;
type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;

export async function handleAppStudioRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (!pathname.startsWith('/api/app-studio')) return false;

  if (method === 'GET' && pathname === '/api/app-studio/templates') {
    sendJson(res, 200, { templates: APP_STUDIO_TEMPLATES.map(({ html: _html, ...meta }) => meta) });
    return true;
  }

  if (method === 'GET' && pathname === '/api/app-studio/projects') {
    sendJson(res, 200, { projects: listAppStudioProjects() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/app-studio/projects') {
    const body = await readJsonBody(req);
    const project = createAppStudioProject({
      title: typeof body.title === 'string' ? body.title : undefined,
      templateId: typeof body.templateId === 'string' ? body.templateId : 'calculator',
      html: typeof body.html === 'string' ? body.html : undefined,
    });
    sendJson(res, 201, { project });
    return true;
  }

  const iterMatch = /^\/api\/app-studio\/projects\/([^/]+)\/iterate$/.exec(pathname);
  if (method === 'POST' && iterMatch) {
    const id = decodeURIComponent(iterMatch[1]);
    const project = getAppStudioProject(id);
    if (!project) { sendJson(res, 404, { error: 'Nie znaleziono projektu.' }); return true; }
    const body = await readJsonBody(req);
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) { sendJson(res, 400, { error: 'Polecenie iteracji jest wymagane.' }); return true; }
    const currentVer = project.versions.find((v) => v.version === project.currentVersion) ?? project.versions.at(-1);
    const currentHtml = currentVer?.html ?? '';
    const sysPrompt = 'Zwróć wyłącznie kompletny, samodzielny plik HTML5 (z inline CSS i JS, zero TODO/Lorem ipsum) w jednym bloku ```html ... ```. Zachowaj działający stan window.nexusAppStorage jeśli występuje.';
    const userPrompt = `Obecny kod HTML:\n\`\`\`html\n${currentHtml.slice(0, 24_000)}\n\`\`\`\n\nWprowadź zmianę: ${prompt}`;
    let out = '';
    let routerErrMsg = '';
    let routerErrKind = '';
    try {
      await routeChatStream(
        {
          botId: 'app-studio',
          botName: 'NEXUS App Studio',
          mode: 'free_pool',
          primary: null,
          fallbacks: [],
          freePoolIds: [],
          useOpenRouterFreeAuto: true,
          messages: [{ role: 'system', content: sysPrompt }, { role: 'user', content: userPrompt }],
          params: { temperature: 0.35, maxTokens: 8192 },
        },
        (ev) => {
          if (ev.type === 'delta' && ev.text) {
            out = ev.replace ? ev.text : out + ev.text;
          } else if (ev.type === 'error') {
            routerErrMsg = ev.message;
            routerErrKind = ev.failureKind ?? '';
          }
        },
      );
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : 'Błąd generowania AI.' });
      return true;
    }
    if (routerErrMsg && !out.trim()) {
      const status =
        routerErrKind === 'http_429' || /\b429\b|wyczerpano limity|quota|rate.?limit/i.test(routerErrMsg)
          ? 429
          : 503;
      sendJson(res, status, { error: routerErrMsg });
      return true;
    }
    const nextHtml = extractHtmlBlock(out);
    const qa = verifyInteractiveHtml(nextHtml, `${project.title} ${prompt}`);
    if (!qa.ok) {
      sendJson(res, 422, { error: 'Wygenerowany kod nie przeszedł kontroli jakości HTML.', qa });
      return true;
    }
    const updated = addAppStudioVersion(id, prompt, nextHtml);
    sendJson(res, 200, { project: updated, qa });
    return true;
  }

  const restoreMatch = /^\/api\/app-studio\/projects\/([^/]+)\/restore\/(\d+)$/.exec(pathname);
  if (method === 'POST' && restoreMatch) {
    const id = decodeURIComponent(restoreMatch[1]);
    const ver = Number(restoreMatch[2]);
    const updated = restoreAppStudioVersion(id, ver);
    if (!updated) { sendJson(res, 404, { error: 'Nie znaleziono projektu lub wersji.' }); return true; }
    sendJson(res, 200, { project: updated });
    return true;
  }

  const vaultMatch = /^\/api\/app-studio\/projects\/([^/]+)\/save-vault$/.exec(pathname);
  if (method === 'POST' && vaultMatch) {
    const id = decodeURIComponent(vaultMatch[1]);
    const project = getAppStudioProject(id);
    if (!project) { sendJson(res, 404, { error: 'Nie znaleziono projektu.' }); return true; }
    const currentVer = project.versions.find((v) => v.version === project.currentVersion) ?? project.versions.at(-1);
    if (!currentVer) { sendJson(res, 400, { error: 'Brak wersji do zapisu.' }); return true; }
    try {
      const safeName = `${project.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32)}_v${currentVer.version}.html`;
      const relPath = `app-studio/${safeName}`;
      const buf = Buffer.from(currentVer.html, 'utf8');
      const storage = createDefaultStorageAdapter();
      await storage.put(relPath, buf, 'text/html');
      const payload = {
        kind: 'document' as const,
        filename: safeName,
        mimeType: 'text/html',
        sizeBytes: buf.byteLength,
        relativePath: relPath,
        storageProvider: storage.provider,
        prompt: currentVer.prompt,
        provider: 'app-studio',
      };
      const asset = isCloudPostgresActive()
        ? await new PgMediaVaultRepository().create(payload)
        : new MediaVaultRepository(getDatabase()).create(payload);
      sendJson(res, 201, { ok: true, asset });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Błąd zapisu do Media Vault.' });
    }
    return true;
  }

  const delMatch = /^\/api\/app-studio\/projects\/([^/]+)$/.exec(pathname);
  if (method === 'DELETE' && delMatch) {
    const ok = deleteAppStudioProject(decodeURIComponent(delMatch[1]));
    sendJson(res, ok ? 200 : 404, { ok });
    return true;
  }

  return false;
}
