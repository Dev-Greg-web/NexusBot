import { describe, expect, it } from 'vitest';
import { listArtifactThemes } from '../../modules/artifacts/artifactThemes.ts';
import { taskRequiresToolExecution } from '../../modules/computer-use/workflowContinuation.ts';
import { CloudflareR2Storage } from '../../shared/storage/objectStorage.ts';
import { _resetPythonBinCacheForTest, resolvePythonBin } from '../../shared/utils/pythonBin.ts';

describe('Cloud audit P0/P1/bonus regressions', () => {
  it('resolves python executable with NEXUS_PYTHON_BIN override and caches cleanly', () => {
    _resetPythonBinCacheForTest();
    expect(resolvePythonBin({ NEXUS_PYTHON_BIN: '/usr/bin/python3' })).toBe('/usr/bin/python3');
    const detected = resolvePythonBin({});
    expect(detected.length).toBeGreaterThan(0);
  });

  it('formats S3 headBucket errors with Code and HTTP status instead of opaque UnknownError', async () => {
    const storage = new CloudflareR2Storage(
      {
        accountId: '',
        accessKeyId: 'k',
        secretAccessKey: 's',
        bucketName: 'b2-bucket',
        endpoint: 'https://s3.eu-central-003.backblazeb2.com',
        region: 'eu-central-003',
      },
      {
        async send() {
          const err = new Error('UnknownError') as Error & { Code?: string; $metadata?: { httpStatusCode?: number } };
          err.Code = 'InvalidAccessKeyId';
          err.$metadata = { httpStatusCode: 403 };
          throw err;
        },
      },
    );
    const res = await storage.headBucket();
    expect(res.ok).toBe(false);
    expect(res.error).toContain('InvalidAccessKeyId');
    expect(res.error).toContain('HTTP 403');
  });

  it('skips workflow continuation when only code_runner is in the routing plan', () => {
    const req = taskRequiresToolExecution({
      agent: {
        id: 'nexus-orchestrator',
        name: 'NEXUS Orchestrator',
        description: '',
        category: 'Operations',
        icon: 'fuzzy-hexagon',
        color: 'indigo',
        instructions: '',
        role: 'system_orchestrator',
        isSystem: true,
        proactive: true,
        capabilities: [],
        tools: [],
        permissions: { 'computer.terminal': true },
        status: 'Ready',
        pinned: true,
        aiConfig: { mode: 'auto_fallback', primary: null, fallbacks: [], freePoolIds: [], useOpenRouterFreeAuto: true, params: { temperature: 0.4, maxTokens: 4096 } },
        createdAt: '',
        updatedAt: '',
      },
      routingPlan: {
        steps: [
          { order: 1, toolId: 'code_runner', toolName: 'Code Runner', reason: '', available: true, permitted: true, dependsOn: [], verificationMethod: '' },
        ],
        selectedToolIds: ['code_runner'],
        multiTool: false,
        requiresComputerUse: false,
        requiresPresentation: false,
        intentSummary: '',
        missingCapabilities: [],
      },
    });
    expect(req.required).toBe(false);
  });

  it('registers all 6 new artifact visual themes', () => {
    const ids = new Set(listArtifactThemes().map((t) => t.id));
    for (const id of [
      'obsidian-emerald',
      'rose-quartz',
      'cyber-aurora',
      'espresso-cream',
      'arctic-lagoon',
      'sunset-copper',
    ]) {
      expect(ids.has(id)).toBe(true);
    }
  });
});
