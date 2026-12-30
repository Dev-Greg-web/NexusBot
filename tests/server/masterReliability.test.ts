import { describe, expect, it } from 'vitest';
import { BROWSER_TOOLS, BROWSER_WEB_SEARCH_TOOL } from '../../modules/browser/browserTools.ts';
import { buildComputerUsePromptBlock } from '../../modules/computer-use/computerUsePrompt.ts';
import { desktopControlArbiter } from '../../shared/desktop-control/desktopControlArbiter.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { ALL_COMPUTER_USE_PERMISSIONS } from '../../shared/contracts/computerUseTypes.ts';
import { PRESENTATION_TOOLS } from '../../modules/presentations/presentationTools.ts';
import { parseComputerToolCallsDetailed } from '../../modules/computer-use/computerUseToolCalls.ts';
import { getRegisteredTool } from '../../modules/tools/toolRegistry.ts';
import { planToolRouting } from '../../modules/tools/universalToolRouter.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';

function makeAgent(): AgentRecord {
  return {
    id: 'nexus-orchestrator',
    name: 'NEXUS Orchestrator',
    role: 'system_orchestrator',
    isSystem: true,
    proactive: true,
    description: 'test',
    systemInstruction: 'test',
    avatar: { kind: 'clay', shape: 'circle', color: '#00bcd4' },
    capabilities: ['computer_use'],
    tools: ['presentation', 'research', 'filesystem', 'document', 'browser', 'code_runner', 'terminal'],
    permissions: Object.fromEntries(ALL_COMPUTER_USE_PERMISSIONS.map((permission) => [permission, true])),
    aiConfig: {
      mode: 'auto_fallback',
      primary: { provider: 'gemini', modelId: 'gemini-2.5-flash' },
      fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
      freePoolIds: [],
      useOpenRouterFreeAuto: false,
      params: { temperature: 0.2, maxTokens: 8192 },
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as unknown as AgentRecord;
}

describe('Master reliability audit — natural-language routing, contracts & safety', () => {
  const agent = makeAgent();

  it('routes plain-language Polish prompts without requiring @computer-use or @web_search', () => {
    const p1 = planToolRouting({ text: 'Zrób prezentację PowerPoint i zapisz ją na pulpicie', agent });
    expect(p1.explicitPreference).toBeNull();
    expect(p1.selectedToolIds).toContain('presentation');
    expect(p1.selectedToolIds).toContain('filesystem');
    expect(p1.requiresComputerUse).toBe(false);

    const p2 = planToolRouting({ text: 'Znajdź informacje w internecie i przygotuj raport PDF', agent });
    expect(p2.selectedToolIds).toContain('research');
    expect(p2.selectedToolIds).toContain('document');
    expect(p2.requiresComputerUse).toBe(false);

    const p3 = planToolRouting({ text: 'Otwórz przeglądarkę, wyszukaj materiały i przygotuj dokument', agent });
    expect(p3.selectedToolIds).toContain('research');
    expect(p3.selectedToolIds).toContain('document');

    const p4 = planToolRouting({ text: 'Przeanalizuj pliki w tym folderze i utwórz arkusz Excel', agent });
    expect(p4.selectedToolIds).toContain('filesystem');
    expect(p4.selectedToolIds).toContain('document');

    const p5 = planToolRouting({ text: 'Zorganizuj moje pliki według kategorii', agent });
    expect(p5.selectedToolIds).toContain('filesystem');
    expect(p5.requiresComputerUse).toBe(false);

    const p6 = planToolRouting({ text: 'Uruchom kod python i sprawdź działanie', agent });
    expect(p6.selectedToolIds).toContain('code_runner');
  }, 15_000);

  it('routes the exact 30-slide ChatGPT Dots natural-language prompt without any @ prefix', () => {
    const plan = planToolRouting({
      text: 'Utwórz prezentację PowerPoint w języku polskim, dokładnie 30 slajdów, na temat ChatGPT Dots. Znajdź informacje, dodaj atrakcyjne grafiki, animacje i przejścia, sprawdź prezentację i zapisz ją na pulpicie.',
      agent,
    });
    expect(plan.explicitPreference).toBeNull();
    expect(plan.requiresPresentation).toBe(true);
    expect(plan.requiresComputerUse).toBe(false);
    expect(plan.selectedToolIds).toEqual(expect.arrayContaining(['research', 'presentation', 'filesystem']));
  });

  it('keeps optional @computer-use prefix working without blocking ordinary requests', () => {
    const explicit = planToolRouting({ text: '@computer-use Otwórz Notatnik i sprawdź okno', agent });
    expect(explicit.explicitPreference).toBe('computer_use');
    expect(explicit.requiresComputerUse).toBe(true);

    const plain = planToolRouting({ text: 'Utwórz prezentację PowerPoint o AI', agent });
    expect(plain.explicitPreference).toBeNull();
    expect(plain.requiresPresentation).toBe(true);
  });

  it('maintains identical canonical schemas across registries, prompt, and parser', () => {
    const createSchema = PRESENTATION_TOOLS.find((t) => t.name === 'presentation_create')!.inputSchema;
    const presTool = getRegisteredTool('presentation')!;
    expect(presTool.inputSchema).toBe(createSchema);
    expect(presTool.requiredParams).toBe(createSchema.required);

    const searchTool = getRegisteredTool('research')!;
    expect(searchTool.inputSchema).toBe(BROWSER_WEB_SEARCH_TOOL.inputSchema);
    expect(searchTool.requiredParams).toBe(BROWSER_WEB_SEARCH_TOOL.inputSchema.required);

    const prompt = buildComputerUsePromptBlock(agent) ?? '';
    expect(prompt).toContain(JSON.stringify(BROWSER_WEB_SEARCH_TOOL.inputSchema));
    expect(prompt).toContain(JSON.stringify(createSchema));

    const known = new Set([...BROWSER_TOOLS, ...PRESENTATION_TOOLS].map((t) => t.name));
    expect(parseComputerToolCallsDetailed('<computer_tool name="computer_type">{"text":"hi"}</computer_tool>', known).errors[0]).toMatch(/Unknown/);
  });

  it('never grants a GUI lease during tool routing or prompt building, and preserves Emergency Stop lock', () => {
    const before = desktopControlArbiter.snapshot();
    expect(before.owner).toBe('IDLE');
    expect(before.taskId).toBeNull();
    planToolRouting({ text: 'Zrób prezentację PowerPoint', agent });
    buildComputerUsePromptBlock(agent);
    const after = desktopControlArbiter.snapshot();
    expect(after.owner).toBe('IDLE');
    expect(after.taskId).toBeNull();
    expect(killSwitch.isStopped()).toBe(false);
  });
});
