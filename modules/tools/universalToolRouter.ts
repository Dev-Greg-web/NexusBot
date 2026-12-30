import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { parseComputerUseCommand } from '../computer-use/computerUseCommand.ts';
import { addSpecializationSteps, detectComputeriusSpecializations } from './computeriusRoutingRules.ts';
import { getRegisteredTool, listRegisteredTools, type UniversalToolId } from './toolRegistry.ts';
import type { ToolStepPayload } from './toolRunner.ts';

export interface ToolRoutingStep {
  order: number;
  toolId: UniversalToolId | string;
  toolName: string;
  reason: string;
  available: boolean;
  permitted: boolean;
  dependsOn: string[];
  verificationMethod: string;
  fallbackToolId?: string;
  warning?: string;
}

export interface ToolRoutingPlan {
  intentSummary: string;
  selectedToolIds: string[];
  steps: ToolRoutingStep[];
  multiTool: boolean;
  explicitPreference: string | null;
  requiresComputerUse: boolean;
  requiresPresentation: boolean;
  guiOnly: boolean;
  missingCapabilities: string[];
  promptBlock: string | null;
}

export interface ToolRoutingInput {
  text: string;
  agent?: AgentRecord | null;
  hasAttachments?: boolean;
  explicitMentions?: string[];
}

// Intent detectors (consider action verb + target object, NOT isolated keywords!)
const GUI_ACTION_RE =
  /(?:^|[^\p{L}\p{N}_])(otwórz|otworz|uruchom|kliknij|wpisz\s+w|przełącz|przelacz|naciśnij|nacisnij|okno|oknie|ekran|ekranie|mysz|klawiatur|interfejs|open|launch|click|type\s+into|press\s+key|window|screen|mouse|keyboard|gui|ui)(?=$|[^\p{L}\p{N}_])/iu;

const EXISTING_APP_EDIT_RE =
  /(istniejąc[yaąeęo]|otwart[yaąeęo]|aktualn[yaąeęo]|obecnie\s+otwart|existing|currently\s+open|already\s+open|active\s+window)/iu;

const CREATE_VERB_RE =
  /(?:^|[^\p{L}\p{N}_])(utwórz|utworz|stwórz|stworz|zrób|zrob|wygeneruj|przygotuj|zaprojektuj|napisz|zbuduj|create|build|generate|make|design|prepare|draft)(?=$|[^\p{L}\p{N}_])/iu;

const PRESENTATION_TARGET_RE =
  /(?:^|[^\p{L}\p{N}_])(prezentacj[aąeęioy]|slajd(?:y|ów|ach|em|ami)?|powerpoint|pptx|\.pptx|pitch\s*deck|slide\s*deck|presentation|slides|keynote)(?=$|[^\p{L}\p{N}_])/iu;

const DOCUMENT_TARGET_RE =
  /(?:^|[^\p{L}\p{N}_])(raport|dokument|pdf|\.pdf|docx|\.docx|word|arkusz|excel|xlsx|\.xlsx|csv|\.csv|spreadsheet|artykuł|artykul|esej|notatk[aęiy]|report|document|whitepaper|memo|markdown|\.md)(?=$|[^\p{L}\p{N}_])/iu;

const RESEARCH_RE =
  /(?:^|[^\p{L}\p{N}_])(znajdź|znajdz|wyszukaj|zbadaj|sprawdź\s+informacj|zbierz\s+informacj|research|search|look\s+up|find\s+info|investigate|gather\s+info|fact[- ]?check)(?=$|[^\p{L}\p{N}_])/iu;

const SAVE_FILE_RE =
  /(?:^|[^\p{L}\p{N}_])(zapisz|pulpit|pulpicie|folder(?:ze|u|y|ów|ach|em|ami)?|katalog(?:u|i|ów|ach|iem|ami)?|plik(?:i|u|ów|ach|iem|ami)?|dysku|save|desktop|directory|file\s+system|move\s+file|copy\s+file)(?=$|[^\p{L}\p{N}_])/iu;

const TERMINAL_RE =
  /(?:^|[^\p{L}\p{N}_])(terminal|powershell|komend[aęy]|polecen|skrypt|uruchom\s+test|command|shell|bash|run\s+test|npm\s+run|vitest|pytest|git\s+status)(?=$|[^\p{L}\p{N}_])/iu;

const SYSTEM_INFO_RE =
  /(?:^|[^\p{L}\p{N}_])(status\s+systemu|diagnostyk|wersj[aę]\s+node|schema\s+version|system\s+info|worker\s+status)(?=$|[^\p{L}\p{N}_])/iu;

const CODE_EXEC_RE =
  /(?:^|[^\p{L}\p{N}_])(uruchom\s+(?:kod|skrypt|python|javascript|node)|wykonaj\s+(?:kod|skrypt|python|javascript|node)|run\s+(?:code|script|python|javascript|node)|execute\s+(?:code|script|python|javascript|node)|@code_runner)(?=$|[^\p{L}\p{N}_])/iu;

const GUI_ONLY_RE =
  /(?:wyłącznie\s+(?:przez\s+|w\s+|za\s+pomocą\s+)?(?:computer[- ]?use|gui|interfejs(?:u|\s+graficznego)?)|tylko\s+(?:przez\s+|w\s+|za\s+pomocą\s+)?(?:computer[- ]?use|gui|interfejs(?:u|\s+graficznego)?)|gui[- ]?only|bez\s+(?:użycia\s+|uzycia\s+)?(?:cli|terminala|powłoki|powloki|shella|bezpośredniego\s+filesystem(?:u)?|filesystem(?:u)?)|no\s+(?:cli|terminal|shell|direct\s+filesystem|filesystem))/iu;

const NEGATED_TOOL_CLAUSE_RE =
  /(?:bez\s+(?:użycia\s+|uzycia\s+)?(?:cli|terminala|powłoki|powloki|shella|bezpośredniego\s+filesystem(?:u)?|filesystem(?:u)?|dokument(?:ów|ow|u)?|narzędzi\s+plikowych)|no\s+(?:cli|terminal|shell|direct\s+filesystem|filesystem|document\s+tool)|nie\s+używaj\s+(?:cli|terminala|filesystem(?:u)?|dokument(?:ów|ow)?))/giu;

function stripNegatedToolClauses(text: string): string {
  return text.replace(NEGATED_TOOL_CLAUSE_RE, ' ');
}

export function planToolRouting(input: ToolRoutingInput): ToolRoutingPlan {
  const raw = (input.text ?? '').trim();
  const registry = listRegisteredTools({ agent: input.agent, hasAttachments: input.hasAttachments });
  const byId = new Map(registry.map((t) => [t.id as string, t]));

  const cuCmd = parseComputerUseCommand(raw);
  const explicitPreference = cuCmd.invoked
    ? (cuCmd.specialization && cuCmd.specialization !== 'auto' ? cuCmd.specialization : 'computer_use')
    : null;
  const effectiveText = cuCmd.invoked ? cuCmd.task : raw;
  const guiOnly = GUI_ONLY_RE.test(effectiveText);
  const classificationText = guiOnly ? stripNegatedToolClauses(effectiveText) : effectiveText;
  const specMatch = detectComputeriusSpecializations(classificationText, cuCmd.invoked ? cuCmd.specialization : undefined);

  const hasGuiAction = GUI_ACTION_RE.test(classificationText);
  const mentionsExistingOrOpen = EXISTING_APP_EDIT_RE.test(classificationText);
  const hasCreateVerb = CREATE_VERB_RE.test(classificationText);
  const mentionsPresentation = PRESENTATION_TARGET_RE.test(classificationText);
  const mentionsDocument = DOCUMENT_TARGET_RE.test(classificationText);
  const mentionsResearch = RESEARCH_RE.test(classificationText);
  const mentionsSave = SAVE_FILE_RE.test(classificationText);
  const mentionsTerminal = TERMINAL_RE.test(classificationText);
  const mentionsCodeExec = CODE_EXEC_RE.test(classificationText);
  const mentionsSysInfo = SYSTEM_INFO_RE.test(classificationText);

  // Distinguish: "edit existing slide in open PowerPoint" (GUI -> computer_use)
  // vs "create a professional presentation about AI" (native -> presentation).
  const isInteractiveExistingPresentation =
    mentionsPresentation && (mentionsExistingOrOpen || (hasGuiAction && !hasCreateVerb));

  const isCreateNewPresentation =
    mentionsPresentation && !isInteractiveExistingPresentation;

  const isInteractiveExistingDoc =
    mentionsDocument && /\b(word|winword|libreoffice|writer|docs)\b/i.test(effectiveText) && (hasGuiAction || mentionsExistingOrOpen);

  const isLongSummarizationPrompt = effectiveText.length > 6000 && !mentionsSave;
  const isCreateNewDocument = mentionsDocument && hasCreateVerb && !isInteractiveExistingDoc && !isLongSummarizationPrompt;

  const planned: Array<{
    toolId: string;
    reason: string;
    dependsOn: string[];
    fallbackToolId?: string;
  }> = [];

  const addStep = (toolId: string, reason: string, dependsOn: string[] = [], fallbackToolId?: string) => {
    if (planned.some((p) => p.toolId === toolId)) return;
    planned.push({ toolId, reason, dependsOn, fallbackToolId });
  };

  if (guiOnly) {
    addStep(
      'computer_use',
      'Task explicitly requires GUI-only execution via Computer Use (no CLI, terminal, filesystem, or native document tool).',
    );
  } else {

  // 1. Explicit attachment inspection when present
  if (input.hasAttachments) {
    addStep('files', 'Message contains attached file(s) to inspect as task input.');
  }

  // 2. Research step (must run BEFORE creation in multi-tool workflows)
  if (mentionsResearch) {
    addStep('research', 'Task requests gathering/verifying background information before producing outputs.');
  }

  // 2b. Computerius specializations (NotebookLM, Gemini, Video Editing, DaVinci Resolve, Browser, Desktop Control)
  addSpecializationSteps(specMatch, addStep, (id) => planned.some((p) => p.toolId === id));

  // 3. Document creation (independent native Document Tool)
  if (isCreateNewDocument) {
    const deps = [
      ...(planned.some((p) => p.toolId === 'research') ? ['research'] : []),
      ...(planned.some((p) => p.toolId === 'notebooklm') ? ['notebooklm'] : []),
      ...(planned.some((p) => p.toolId === 'gemini') ? ['gemini'] : []),
    ];
    addStep(
      'document',
      'Task requires creating a structured document/report without needing interactive GUI control.',
      deps,
      'computer_use',
    );
  }

  // 4. Presentation creation (independent Native Presentation Tool — NO Computer Use needed!)
  if (isCreateNewPresentation) {
    const deps = [
      ...(planned.some((p) => p.toolId === 'research') ? ['research'] : []),
      ...(planned.some((p) => p.toolId === 'document') ? ['document'] : []),
    ];
    addStep(
      'presentation',
      'Task requests creating a new presentation — Native Presentation Tool provides 12 layouts, themes, charts, effects, and Visual QA without opening PowerPoint GUI.',
      deps,
      'computer_use',
    );
  }

  // 5. Filesystem persistence step when saving/organizing output files
  if (mentionsSave && (isCreateNewDocument || isCreateNewPresentation || !isInteractiveExistingPresentation)) {
    const deps = planned
      .map((p) => p.toolId)
      .filter((id) => id === 'document' || id === 'presentation' || id === 'davinci_resolve');
    if (isCreateNewDocument || isCreateNewPresentation || mentionsSave) {
      addStep(
        'filesystem',
        'Task explicitly requires saving/organizing or verifying output files in approved user directories.',
        deps,
      );
    }
  }

  // 6. Code runner execution when running Python/JS code is requested
  if (mentionsCodeExec && !isCreateNewPresentation) {
    addStep('code_runner', 'Task requests executing Python or JavaScript code in a restricted ephemeral workspace (`code_run`).');
  }

  // 7. Terminal execution when command/script/test execution is requested
  if (mentionsTerminal && !mentionsCodeExec && !isCreateNewPresentation) {
    addStep('terminal', 'Task requests executing a shell command, script, or automated verification suite.');
  }

  // 7. System info diagnostics
  if (mentionsSysInfo) {
    addStep('system_info', 'Task asks for NEXUS runtime diagnostics or worker status.');
  }

  // 8. Computer Use / Desktop Control ONLY when genuinely required (never force GUI for native tasks!)
  const handledByNativeModule =
    isCreateNewPresentation ||
    isCreateNewDocument ||
    specMatch.notebooklm ||
    specMatch.gemini ||
    specMatch.videoEditing ||
    specMatch.davinciResolve;
  if (explicitPreference === 'computer_use') {
    if (!handledByNativeModule || isInteractiveExistingPresentation || isInteractiveExistingDoc) {
      addStep(
        'computer_use',
        'User explicitly invoked @computer-use for desktop/application interaction.',
      );
    }
  } else if (isInteractiveExistingPresentation) {
    addStep(
      'computer_use',
      'Task requires interacting with an existing slide inside PowerPoint GUI (mouse/keyboard/window control).',
      [],
      'presentation',
    );
  } else if (isInteractiveExistingDoc) {
    addStep(
      'computer_use',
      'Task requires interacting with an open Word/editor window via GUI.',
      [],
      'document',
    );
  } else if (hasGuiAction && !isCreateNewPresentation && !isCreateNewDocument && !mentionsTerminal) {
    addStep(
      'computer_use',
      'Task requires direct mouse, keyboard, screen observation, or desktop window interaction.',
    );
  }

  // 9. Explicit @mentions other than @computer-use (respect if registered)
  for (const mention of input.explicitMentions ?? []) {
    const lower = mention.toLowerCase();
    if (lower === 'computer-use' || lower === 'computer_use') continue;
    if (getRegisteredTool(lower)) {
      addStep(lower, `User explicitly referenced @${lower}.`);
    }
  }
  }

  const missingCapabilities: string[] = [];
  const steps: ToolRoutingStep[] = planned.map((p, idx) => {
    const info = byId.get(p.toolId);
    const available = info ? info.available : false;
    const permitted = info ? info.permitted : false;
    let warning: string | undefined;
    if (!info) {
      warning = `Tool "${p.toolId}" is not registered.`;
      missingCapabilities.push(p.toolId);
    } else if (!available) {
      warning = info.reason ?? `Tool "${info.name}" is currently unavailable.`;
      missingCapabilities.push(`${p.toolId} (${warning})`);
    } else if (!permitted) {
      warning = info.reason ?? `Agent lacks required permissions for "${info.name}".`;
      missingCapabilities.push(`${p.toolId} (${warning})`);
    }
    return {
      order: idx + 1,
      toolId: p.toolId,
      toolName: info?.name ?? p.toolId,
      reason: p.reason,
      available,
      permitted,
      dependsOn: p.dependsOn,
      verificationMethod: info?.verificationMethod ?? 'Manual result inspection',
      fallbackToolId: p.fallbackToolId,
      warning,
    };
  });

  const selectedToolIds = steps.map((s) => s.toolId);
  const multiTool = steps.length > 1;
  const requiresComputerUse = !getRuntimeConfig().isCloud && (guiOnly || selectedToolIds.includes('computer_use'));
  const requiresPresentation = !guiOnly && selectedToolIds.includes('presentation');

  let intentSummary = 'Direct conversational response (no specialized tool required).';
  if (guiOnly) {
    intentSummary = 'GUI-only desktop interaction strictly via Computer Use (desk-mcp).';
  } else if (isInteractiveExistingPresentation) {
    intentSummary = 'Interactive modification of an existing presentation/slide inside PowerPoint GUI.';
  } else if (multiTool && isCreateNewPresentation) {
    intentSummary = `Multi-tool workflow producing verified outputs including a designed presentation (${selectedToolIds.join(' -> ')}).`;
  } else if (isCreateNewPresentation) {
    intentSummary = 'Create a new professionally designed presentation using Native Presentation Tool (no GUI needed).';
  } else if (isCreateNewDocument) {
    intentSummary = 'Create a structured document/report using Document Tool.';
  } else if (requiresComputerUse) {
    intentSummary = 'Desktop GUI interaction via Computer Use.';
  } else if (steps.length > 0) {
    intentSummary = `Execute task using ${selectedToolIds.join(', ')}.`;
  }

  let promptBlock: string | null = null;
  if (steps.length > 0) {
    const stepLines = steps.map((s) => {
      const deps = s.dependsOn.length > 0 ? ` [after: ${s.dependsOn.join(', ')}]` : '';
      const statusTag = !s.available ? ' [UNAVAILABLE]' : !s.permitted ? ' [NO_PERMISSION]' : ' [READY]';
      const warn = s.warning ? `\n   Warning: ${s.warning}${s.fallbackToolId ? ` (consider alternative: ${s.fallbackToolId})` : ''}` : '';
      return `${s.order}. **${s.toolName}** (\`${s.toolId}\`)${statusTag}${deps}\n   Reason: ${s.reason}\n   Verify: ${s.verificationMethod}${warn}`;
    });
    promptBlock = [
      '## UNIVERSAL TOOL ROUTING PLAN (auto-selected by NEXUS Orchestrator)',
      `Intent: ${intentSummary}`,
      explicitPreference ? `Explicit user tool preference: \`@${explicitPreference}\` (permissions and safety rules remain enforced).` : 'Selection mode: automatic (no manual prefix required).',
      '',
      ...stepLines,
      '',
      'Routing rules:',
      ...(guiOnly
        ? [
            '- STRICT GUI-ONLY MODE: Use ONLY `desk-mcp` GUI tools (`computer_*`).',
            '- Do NOT call `fs_*`, `doc_*`, `shell_*`, `code_*`, or `presentation_*` tools.',
            '- Verify results visually using `computer_screenshot` and active window checks.',
          ]
        : [
            '- Follow the selected tool order and pass outputs from earlier steps into later steps.',
            '- Do NOT launch Computer Use GUI automation if a native dedicated tool can complete the task reliably.',
          ]),
      '- Never claim success if a required tool is UNAVAILABLE or NO_PERMISSION; report the exact limitation and propose an alternative.',
      '- Independently verify produced artifacts before reporting COMPLETED.',
    ].join('\n');
  }

  return {
    intentSummary,
    selectedToolIds,
    steps,
    multiTool,
    explicitPreference,
    requiresComputerUse,
    requiresPresentation,
    guiOnly,
    missingCapabilities,
    promptBlock,
  };
}

export function emitRoutingSteps(plan: ToolRoutingPlan, emitStep: (step: ToolStepPayload) => void): void {
  const now = Date.now();
  for (const step of plan.steps) {
    const hasIssue = !step.available || !step.permitted;
    emitStep({
      id: `route-${step.toolId}-${now}-${step.order}`,
      kind: hasIssue ? 'tool_error' : 'tool_call',
      title: step.toolName,
      text: hasIssue
        ? `${step.warning ?? 'Tool unavailable'} — Powód wyboru: ${step.reason}`
        : `Wybrano automatycznie: ${step.reason}`,
      status: hasIssue ? 'error' : 'done',
      timestamp: now + step.order,
      toolId: step.toolId,
      reason: step.reason,
      startedAt: now,
      verified: false,
    });
  }
}
