import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addAppStudioVersion,
  createAppStudioProject,
  deleteAppStudioProject,
  listAppStudioProjects,
  restoreAppStudioVersion,
} from '../../modules/app-studio/appStudioStore.ts';
import { APP_STUDIO_TEMPLATES } from '../../modules/app-studio/appStudioTemplates.ts';
import { injectStorageBridge } from '../../modules/app-studio/appStudioStorageBridge.ts';
import { verifyInteractiveHtml } from '../../modules/artifacts/htmlQualityGate.ts';
import {
  formatCustomModelId,
  parseCustomModelRef,
  resolveCustomEndpointCandidateRefs,
  streamCustomOpenAiChat,
} from '../../modules/router/customOpenAiAdapter.ts';
import { upsertCustomOpenAiEndpoint } from '../../modules/ai/customOpenAiEndpoints.ts';

const origStudioPath = process.env.NEXUS_APP_STUDIO_PATH;
const origEpPath = process.env.NEXUS_CUSTOM_ENDPOINTS_PATH;
const origVaultPath = process.env.NEXUS_SECRETS_PATH;

afterEach(() => {
  vi.restoreAllMocks();
  if (origStudioPath === undefined) delete process.env.NEXUS_APP_STUDIO_PATH;
  else process.env.NEXUS_APP_STUDIO_PATH = origStudioPath;
  if (origEpPath === undefined) delete process.env.NEXUS_CUSTOM_ENDPOINTS_PATH;
  else process.env.NEXUS_CUSTOM_ENDPOINTS_PATH = origEpPath;
  if (origVaultPath === undefined) delete process.env.NEXUS_SECRETS_PATH;
  else process.env.NEXUS_SECRETS_PATH = origVaultPath;
});

describe('Etap 3: NEXUS App Studio Lite & Custom OpenAI Router Adapter', () => {
  it('provides 5 valid interactive starters passing htmlQualityGate and supports storage bridge injection', () => {
    expect(APP_STUDIO_TEMPLATES).toHaveLength(5);
    const ids = APP_STUDIO_TEMPLATES.map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(['calculator', 'quiz', 'game2d', 'scene3d', 'dashboard']));

    for (const tpl of APP_STUDIO_TEMPLATES) {
      const qa = verifyInteractiveHtml(tpl.html, tpl.name);
      expect(qa.ok, `Template ${tpl.id} failed QA: ${qa.errors.join('; ')}`).toBe(true);
      const bridged = injectStorageBridge(tpl.html, 'app-test-1');
      expect(bridged).toContain('window.nexusAppStorage');
      expect(bridged).toContain('app-test-1');
    }
  });

  it('creates, versions, restores, and deletes App Studio projects', () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nx-studio-test-'));
    process.env.NEXUS_APP_STUDIO_PATH = path.join(tmpDir, 'projects.json');
    try {
      const proj = createAppStudioProject({ title: 'Mój Kalkulator', templateId: 'calculator' });
      expect(proj.currentVersion).toBe(1);
      expect(proj.versions).toHaveLength(1);

      const v2 = addAppStudioVersion(proj.id, 'Dodaj nagłówek', proj.versions[0].html.replace('Kalkulator Oszczędności', 'Kalkulator Pro'));
      expect(v2?.currentVersion).toBe(2);
      expect(v2?.versions).toHaveLength(2);

      const restored = restoreAppStudioVersion(proj.id, 1);
      expect(restored?.currentVersion).toBe(1);
      expect(listAppStudioProjects()).toHaveLength(1);

      expect(deleteAppStudioProject(proj.id)).toBe(true);
      expect(listAppStudioProjects()).toHaveLength(0);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('resolves enabled custom OpenAI endpoints in Smart Router and streams SSE without leaking secrets', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nx-custom-router-'));
    process.env.NEXUS_CUSTOM_ENDPOINTS_PATH = path.join(tmpDir, 'eps.json');
    process.env.NEXUS_SECRETS_PATH = path.join(tmpDir, 'vault.enc.json');
    try {
      const ep = upsertCustomOpenAiEndpoint({
        name: 'Local vLLM',
        baseUrl: 'https://custom-llm.example.com/v1',
        apiKey: 'sk-super-secret-custom-key-1234',
        models: ['qwen-custom-7b'],
        enabled: true,
      });
      const refs = resolveCustomEndpointCandidateRefs();
      expect(refs.some((r) => r.modelId === formatCustomModelId(ep.id, 'qwen-custom-7b'))).toBe(true);

      const parsed = parseCustomModelRef(formatCustomModelId(ep.id, 'qwen-custom-7b'));
      expect(parsed).toEqual({ endpointId: ep.id, upstreamModel: 'qwen-custom-7b' });

      const encoder = new TextEncoder();
      const ssePayload = 'data: {"choices":[{"delta":{"content":"Cześć "}}]}\n\ndata: {"choices":[{"delta":{"content":"świecie!"}}]}\n\ndata: [DONE]\n\n';
      vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
        expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer sk-super-secret-custom-key-1234');
        return {
          ok: true,
          status: 200,
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode(ssePayload));
              controller.close();
            },
          }),
        };
      }));

      const deltas: string[] = [];
      const res = await streamCustomOpenAiChat({
        endpointId: ep.id,
        upstreamModel: 'qwen-custom-7b',
        messages: [{ role: 'user', content: 'Hej' }],
        onDelta: (t) => deltas.push(t),
      });
      expect(res.ok).toBe(true);
      expect(res.text).toBe('Cześć świecie!');
      expect(deltas.join('')).toBe('Cześć świecie!');

      // Verify error redaction never leaks API key
      vi.stubGlobal('fetch', vi.fn(async () => ({
        ok: false,
        status: 401,
        text: async () => 'Invalid key sk-super-secret-custom-key-1234',
      })));
      const errRes = await streamCustomOpenAiChat({
        endpointId: ep.id,
        upstreamModel: 'qwen-custom-7b',
        messages: [{ role: 'user', content: 'Hej' }],
        onDelta: () => {},
      });
      expect(errRes.ok).toBe(false);
      expect(errRes.error).not.toContain('sk-super-secret-custom-key-1234');
      expect(errRes.error).toContain('[REDACTED]');
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
