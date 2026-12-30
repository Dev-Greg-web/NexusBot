import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { DEFAULT_ORCHESTRATOR_COMPUTER_PERMISSIONS } from '../../modules/orchestrator/systemOrchestrator.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import {
  listRegisteredTools,
  registerTool,
  unregisterTool,
} from '../../modules/tools/toolRegistry.ts';
import { planToolRouting } from '../../modules/tools/universalToolRouter.ts';
import { executePresentationTool } from '../../modules/tools/presentationTool.ts';

const fullAgent: AgentRecord = {
  id: 'test-orch',
  name: 'Test Orchestrator',
  description: 'Test',
  category: 'Operations',
  icon: 'star',
  color: 'azure',
  avatarColor: '#22d3ee',
  instructions: 'Test',
  role: 'system_orchestrator',
  isSystem: true,
  proactive: false,
  pinned: false,
  status: 'Ready',
  capabilities: ['orchestration'],
  tools: [],
  permissions: {
    delegate: true,
    readMemory: true,
    writeMemory: true,
    ...DEFAULT_ORCHESTRATOR_COMPUTER_PERMISSIONS,
  },
  aiConfig: {
    mode: 'auto_fallback',
    primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
    fallbacks: [],
    freePoolIds: [],
    useOpenRouterFreeAuto: false,
    params: { temperature: 0.3, maxTokens: 2048 },
  },
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const noPermAgent: AgentRecord = {
  ...fullAgent,
  id: 'no-perm',
  role: 'specialist',
  isSystem: false,
  permissions: {
    'computer.observe': false,
    'computer.mouse': false,
    'computer.keyboard': false,
    'computer.windows': false,
    'computer.files.read': false,
    'computer.files.write': false,
    'computer.files.delete': false,
    'computer.terminal': false,
  },
};

const tempDirs: string[] = [];
afterEach(() => {
  if (killSwitch.isStopped()) killSwitch.release();
  while (tempDirs.length > 0) {
    try { rmSync(tempDirs.pop()!, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe('Universal Tool Registry & Router', () => {
  it('1. automatically selects Native Presentation Tool without requiring @computer-use', async () => {
    const plan = planToolRouting({
      text: 'Utwórz profesjonalną prezentację o sztucznej inteligencji',
      agent: fullAgent,
    });
    expect(plan.requiresPresentation).toBe(true);
    expect(plan.requiresComputerUse).toBe(false);
    expect(plan.selectedToolIds).toContain('presentation');
    expect(plan.selectedToolIds).not.toContain('computer_use');
    expect(plan.explicitPreference).toBeNull();
    expect(plan.promptBlock).toContain('Native Presentation Tool');
  });

  it('2. selects Computer Use when editing an existing slide in open PowerPoint', async () => {
    const plan = planToolRouting({
      text: 'Otwórz PowerPoint i zmodyfikuj istniejący slajd',
      agent: fullAgent,
    });
    expect(plan.requiresComputerUse).toBe(true);
    expect(plan.selectedToolIds).toContain('computer_use');
    expect(plan.requiresPresentation).toBe(false);
  });

  it('3. selects Document Tool for creating reports/documents', async () => {
    const plan = planToolRouting({
      text: 'Przygotuj raport w formacie markdown o wynikach sprzedaży Q4',
      agent: fullAgent,
    });
    expect(plan.selectedToolIds).toContain('document');
    expect(plan.selectedToolIds).not.toContain('computer_use');
  });

  it('4. plans multi-tool workflows with proper dependencies', async () => {
    const plan = planToolRouting({
      text: 'Znajdź informacje o rynku AI, przygotuj raport PDF, utwórz prezentację i zapisz oba pliki na pulpicie',
      agent: fullAgent,
    });
    expect(plan.multiTool).toBe(true);
    expect(plan.selectedToolIds).toEqual(
      expect.arrayContaining(['research', 'document', 'presentation', 'filesystem']),
    );
    const presStep = plan.steps.find((s) => s.toolId === 'presentation');
    const fsStep = plan.steps.find((s) => s.toolId === 'filesystem');
    expect(presStep?.dependsOn).toContain('research');
    expect(fsStep?.dependsOn).toEqual(expect.arrayContaining(['document', 'presentation']));
    expect(plan.requiresComputerUse).toBe(false);
  });

  it('5. respects explicit @computer-use preference while enforcing permissions', async () => {
    const planOk = planToolRouting({
      text: '@computer-use Otwórz Notatnik i wpisz test',
      agent: fullAgent,
    });
    expect(planOk.explicitPreference).toBe('computer_use');
    expect(planOk.requiresComputerUse).toBe(true);

    const planDenied = planToolRouting({
      text: '@computer-use Otwórz Notatnik',
      agent: noPermAgent,
    });
    expect(planDenied.explicitPreference).toBe('computer_use');
    const cuStep = planDenied.steps.find((s) => s.toolId === 'computer_use');
    expect(cuStep?.permitted).toBe(false);
    expect(planDenied.missingCapabilities.length).toBeGreaterThan(0);
  });

  it('6. handles unavailable/missing tools transparently and supports dynamic tool registration', async () => {
    // Unpermitted agent requesting presentation gets warning + missingCapabilities
    const plan = planToolRouting({
      text: 'Utwórz prezentację o produkcie',
      agent: noPermAgent,
    });
    expect(plan.selectedToolIds).toContain('presentation');
    expect(plan.steps[0].permitted).toBe(false);
    expect(plan.steps[0].warning).toMatch(/permission/i);

    // Dynamic registration without modifying Orchestrator
    registerTool({
      id: 'research', // temporarily override metadata test via custom key cast
      name: 'Custom Probe Tool',
      description: 'Probe',
      capabilities: ['probe'],
      supportedTaskTypes: ['probe'],
      requiredParams: [],
      inputSchema: {},
      outputSchema: {},
      requiredPermissions: [],
      limitations: [],
      verificationMethod: 'none',
      priority: 99,
      native: true,
      checkAvailability: () => ({ available: true, permitted: true }),
    });
    expect(listRegisteredTools({ agent: fullAgent }).some((t) => t.name === 'Custom Probe Tool')).toBe(true);
    unregisterTool('research');
  });

  it('7 & 8. detects invalid PPTX and inspects effectsSaved on real designed PPTX', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-utr-'));
    tempDirs.push(dir);
    const bad = path.join(dir, 'invalid.pptx');
    writeFileSync(bad, 'plain text pretending to be pptx', 'utf8');
    const badRes = await executePresentationTool('presentation_inspect', { filePath: bad }, [dir]);
    expect(badRes.ok).toBe(false);
    expect(badRes.verified).toBe(false);

    const out = path.join(dir, 'effects-check.pptx');
    const build = await executePresentationTool(
      'presentation_create',
      {
        outputPath: out,
        applyEffects: true,
        spec: {
          title: 'Effects Verification Deck',
          theme: 'tech_slate',
          plan: { topic: 'AI', coreThesis: 'Real COM effects saved in OOXML' },
          slides: [
            { layout: 'hero', title: 'Sztuczna Inteligencja', subtitle: 'Nowy rozdział automatyzacji' },
            { layout: 'statistics', title: 'Metryki', stats: [{ value: '95%', label: 'Dokładność' }] },
            { layout: 'conclusion', title: 'Podsumowanie', bullets: ['Gotowe do wdrożenia'] },
          ],
          effects: { enabled: true, transition: 'fade', transitionDurationSec: 0.4, entranceAnimations: 'subtle' },
        },
      },
      [dir],
    );
    expect(build.ok).toBe(true);
    const inspect = await executePresentationTool('presentation_inspect', { filePath: out }, [dir]);
    expect(inspect.ok).toBe(true);
    const raw = inspect.raw as { effectsSaved?: { transitionsCount: number; animationsCount: number } };
    expect(raw.effectsSaved).toBeDefined();
    expect(raw.effectsSaved!.transitionsCount).toBeGreaterThanOrEqual(1);
    expect(raw.effectsSaved!.animationsCount).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it('11. blocks native tools and computer_use in router when Emergency Stop is active', async () => {
    killSwitch.activate('test universal router estop');
    const plan = planToolRouting({
      text: 'Utwórz prezentację i otwórz PowerPoint',
      agent: fullAgent,
    });
    expect(plan.steps.every((s) => !s.available)).toBe(true);
    expect(plan.missingCapabilities.length).toBeGreaterThan(0);
    killSwitch.release();
  });
});
