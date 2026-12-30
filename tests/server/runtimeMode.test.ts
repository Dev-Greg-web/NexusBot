import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { getRuntimeConfig, getRuntimeMode, unavailableInCloudPayload } from '../../shared/config/runtimeMode.ts';
import { handleSystemDialogRoutes } from '../../apps/backend/routes/systemDialogRoutes.ts';
import { handleComputerUseRoutes } from '../../apps/backend/routes/computerUseRoutes.ts';
import { handleComputerUseBrowserRoutes } from '../../apps/backend/routes/computerUseBrowserRoutes.ts';
import { fetchOllamaModels, getOllamaStatus } from '../../shared/providers/ollama.ts';

function createMockRes() {
  let statusCode = 0;
  let body: unknown = null;
  const res = {
    writeHead(status: number) { statusCode = status; },
    end(payload?: string) { body = payload ? JSON.parse(payload) : null; },
  } as unknown as ServerResponse;
  return { res, getStatus: () => statusCode, getBody: () => body as Record<string, unknown> };
}

const savedMode = process.env.NEXUS_RUNTIME_MODE;
const savedRender = process.env.RENDER;
const savedOllama = process.env.OLLAMA_BASE_URL;

afterEach(() => {
  if (savedMode === undefined) delete process.env.NEXUS_RUNTIME_MODE;
  else process.env.NEXUS_RUNTIME_MODE = savedMode;
  if (savedRender === undefined) delete process.env.RENDER;
  else process.env.RENDER = savedRender;
  if (savedOllama === undefined) delete process.env.OLLAMA_BASE_URL;
  else process.env.OLLAMA_BASE_URL = savedOllama;
});

describe('runtimeMode & cloud desktop guards', () => {
  it('defaults to local mode on 127.0.0.1:8787 with desktop capabilities enabled', () => {
    const mode = getRuntimeMode({});
    expect(mode).toBe('local');
    const cfg = getRuntimeConfig({});
    expect(cfg.isLocal).toBe(true);
    expect(cfg.isCloud).toBe(false);
    expect(cfg.host).toBe('127.0.0.1');
    expect(cfg.port).toBe(8787);
    expect(cfg.capabilities.desktopControlEnabled).toBe(true);
    expect(cfg.capabilities.nativeFolderPickerEnabled).toBe(true);
    expect(cfg.capabilities.localVoiceBinariesEnabled).toBe(true);
    expect(cfg.capabilities.chromeCdpEnabled).toBe(true);
    expect(cfg.capabilities.localOllamaEnabled).toBe(true);
  });

  it('switches to cloud mode when NEXUS_RUNTIME_MODE=cloud or RENDER is set', () => {
    expect(getRuntimeMode({ NEXUS_RUNTIME_MODE: 'cloud' })).toBe('cloud');
    expect(getRuntimeMode({ RENDER: 'true' })).toBe('cloud');
    expect(getRuntimeMode({ RENDER: 'true', NEXUS_RUNTIME_MODE: 'local' })).toBe('local');

    const cfg = getRuntimeConfig({
      RENDER: 'true',
      PORT: '10000',
      DATABASE_URL: 'postgresql://user:pass@ep.neon.tech/neondb?sslmode=require',
      NEXUS_ALLOWED_ORIGINS: 'https://nexus.onrender.com/, https://custom.example.com',
    });
    expect(cfg.isCloud).toBe(true);
    expect(cfg.host).toBe('0.0.0.0');
    expect(cfg.port).toBe(10000);
    expect(cfg.usePostgres).toBe(true);
    expect(cfg.capabilities.desktopControlEnabled).toBe(false);
    expect(cfg.capabilities.nativeFolderPickerEnabled).toBe(false);
    expect(cfg.capabilities.localVoiceBinariesEnabled).toBe(false);
    expect(cfg.capabilities.chromeCdpEnabled).toBe(false);
    expect(cfg.capabilities.localOllamaEnabled).toBe(false);
    expect(cfg.allowedOrigins).toEqual(['https://nexus.onrender.com', 'https://custom.example.com']);
  });

  it('returns clean unavailable_in_cloud payload for desktop-only routes', async () => {
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    const sendJson = (res: ServerResponse, status: number, payload: unknown) => {
      res.writeHead(status);
      res.end(JSON.stringify(payload));
    };
    const readJsonBody = async () => ({});
    const req = {} as IncomingMessage;

    const r1 = createMockRes();
    const handled1 = await handleSystemDialogRoutes('POST', '/api/system/pick-folder', req, r1.res, readJsonBody, sendJson);
    expect(handled1).toBe(true);
    expect(r1.getStatus()).toBe(503);
    expect(r1.getBody().status).toBe('unavailable_in_cloud');
    expect(r1.getBody().feature).toBe('native_folder_picker');

    const r2 = createMockRes();
    const handled2 = await handleComputerUseRoutes('POST', '/api/computer-use/start', req, r2.res, readJsonBody, sendJson, new URLSearchParams());
    expect(handled2).toBe(true);
    expect(r2.getStatus()).toBe(503);
    expect(r2.getBody().status).toBe('unavailable_in_cloud');
    expect(r2.getBody().feature).toBe('desktop_control');

    const r3 = createMockRes();
    const handled3 = await handleComputerUseBrowserRoutes('POST', '/api/computer-use/browser/session/start', req, r3.res, readJsonBody, sendJson, new URLSearchParams());
    expect(handled3).toBe(true);
    expect(r3.getStatus()).toBe(503);
    expect(r3.getBody().status).toBe('unavailable_in_cloud');
    expect(r3.getBody().feature).toBe('chrome_cdp');
  });

  it('skips probing local Ollama in cloud mode without remote OLLAMA_BASE_URL', async () => {
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    delete process.env.OLLAMA_BASE_URL;
    const status = await getOllamaStatus({ forceRefresh: true });
    expect(status.status).toBe('not_connected');
    expect(status.configured).toBe(false);
    expect(status.message).toMatch(/chmurowym/i);
    const models = await fetchOllamaModels({ forceRefresh: true });
    expect(models).toEqual([]);
  });

  it('formats unavailableInCloudPayload consistently', () => {
    expect(unavailableInCloudPayload('test_feat', 'Brak w chmurze')).toEqual({
      ok: false,
      status: 'unavailable_in_cloud',
      feature: 'test_feat',
      error: 'Brak w chmurze',
    });
  });
});
