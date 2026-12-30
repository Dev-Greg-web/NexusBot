import type { AgentRecord } from '../../../shared/database/repositories/interfaces.ts';
import type { RouterEvent, RouteRequest } from '../../../modules/router/router.ts';
import type { ReasoningEffort } from '../../../shared/providers/streamers.ts';
import type { IncomingAttachment, ToolStepPayload } from '../../../modules/tools/toolRunner.ts';
import { extractImagePayloads, formatAttachmentsForPrompt, parseToolMentions, runMentionedTools } from '../../../modules/tools/toolRunner.ts';
import { emitRoutingSteps, planToolRouting, type ToolRoutingPlan } from '../../../modules/tools/universalToolRouter.ts';
import { parseComputerUseCommand } from '../../../modules/computer-use/computerUseCommand.ts';
import { buildGroundingContextBlock } from '../../../modules/presentations/presentationGrounding.ts';
import { buildPresentationDirective, isPresentationRequest } from '../../../modules/presentations/presentationPlanner.ts';
import { buildDocumentDirective, isDocumentRequest } from '../../../modules/documents/documentDirective.ts';
import { detectArtifactIntent, type ArtifactIntentResult } from '../../../modules/artifacts/artifactIntent.ts';
import { extractPresentationRequirements, type PresentationRequirementsContract } from '../../../modules/presentations/presentationRequirements.ts';
import { buildGeminiDirective } from '../../../modules/integrations/gemini/geminiService.ts';
import { buildNotebookLmDirective } from '../../../modules/integrations/notebooklm/notebooklmService.ts';
import { buildVideoEditingDirective } from '../../../modules/media/video/videoEditingService.ts';
import { computerUseService } from '../../../modules/computer-use/computerUseService.ts';
import { deskMcpManager } from '../../../modules/computer-use/deskMcpManager.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import { agentHasAnyComputerPermission, buildComputerUsePromptBlock, supportsVision } from '../../../modules/computer-use/computerUseLoop.ts';

export function createRouteConfig(body: Record<string, unknown>, botId: string, botName: string, primary: RouteRequest['primary'], agent: AgentRecord | null): Omit<RouteRequest, 'messages'> {
  const params = (body.params && typeof body.params === 'object' ? body.params : {}) as { temperature?: unknown; maxTokens?: unknown; effort?: unknown };
  const rawEffort = params.effort ?? body.effort ?? (agent?.aiConfig as { effort?: unknown } | undefined)?.effort;
  const effort: ReasoningEffort | undefined = rawEffort === 'low' || rawEffort === 'medium' || rawEffort === 'high' ? rawEffort : undefined;
  return {
    botId, botName,
    mode: body.mode === 'auto_fallback' || body.mode === 'free_pool' ? body.mode : 'manual',
    primary,
    fallbacks: Array.isArray(body.fallbacks) ? body.fallbacks as RouteRequest['fallbacks'] : [],
    freePoolIds: Array.isArray(body.freePoolIds) ? body.freePoolIds as string[] : [],
    useOpenRouterFreeAuto: Boolean(body.useOpenRouterFreeAuto),
    params: {
      temperature: typeof params.temperature === 'number' && Number.isFinite(params.temperature) ? params.temperature : 0.7,
      maxTokens: typeof params.maxTokens === 'number' && Number.isFinite(params.maxTokens) && params.maxTokens > 0
        ? Math.min(65536, Math.max(128, Math.round(params.maxTokens)))
        : 8192,
      effort,
    },
  };
}

function injectSystemBlocks(messages: RouteRequest['messages'], blocks: Array<string | null>): RouteRequest['messages'] {
  const combined = blocks.filter((block): block is string => Boolean(block?.trim())).join('\n\n');
  if (!combined) return messages;
  const index = messages.findIndex((message) => message.role === 'system');
  return index < 0 ? [{ role: 'system', content: combined }, ...messages] : messages.map((message, i) => i === index ? { ...message, content: `${message.content}\n\n${combined}` } : message);
}

function appendToLastUser(messages: RouteRequest['messages'], additions: string[]): RouteRequest['messages'] {
  const extra = additions.filter(Boolean).join('\n\n');
  const reversedIndex = [...messages].reverse().findIndex((message) => message.role === 'user');
  if (!extra || reversedIndex < 0) return messages;
  const target = messages.length - 1 - reversedIndex;
  return messages.map((message, i) => i === target ? { ...message, content: `${message.content}\n\n${extra}` } : message);
}

export async function prepareChatMessages(opts: {
  body: Record<string, unknown>;
  db: Parameters<typeof runMentionedTools>[0]['db'];
  rawMessages: RouteRequest['messages'];
  lastUserText: string;
  botName: string;
  agent: AgentRecord | null;
  attachments: IncomingAttachment[];
  routeConfig: Omit<RouteRequest, 'messages'>;
  systemBlocks: Array<string | null>;
  emitError: (event: RouterEvent) => void;
  emitToolStep: (step: ToolStepPayload) => void;
  signal?: AbortSignal;
}): Promise<{
  messages: RouteRequest['messages'];
  systemMessages: RouteRequest['messages'];
  routingPlan: ToolRoutingPlan;
  explicitComputerUse: boolean;
  presentationRequirements?: PresentationRequirementsContract;
  artifactIntent?: ArtifactIntentResult;
} | null> {
  const { lastUserText, agent, attachments } = opts;
  const disableAutoTools = opts.body.disableAutoTools === true;
  if (disableAutoTools) {
    const emptyPlan: ToolRoutingPlan = {
      intentSummary: 'Auto-tools disabled for this turn',
      selectedToolIds: [], steps: [], multiTool: false, explicitPreference: null,
      requiresComputerUse: false, requiresPresentation: false, guiOnly: false,
      missingCapabilities: [], promptBlock: null,
    };
    const systemMessages = injectSystemBlocks(opts.rawMessages, opts.systemBlocks);
    return { messages: systemMessages, systemMessages, routingPlan: emptyPlan, explicitComputerUse: false };
  }
  const extraBlocks: string[] = [];
  const command = parseComputerUseCommand(lastUserText);
  if (command.invoked) {
    if (command.error) { opts.emitError({ type: 'error', message: command.error }); return null; }
    if (killSwitch.isStopped()) {
      const state = killSwitch.getState();
      const message = `Computer Use is locked: Emergency Stop is active${state.reason ? ` (${state.reason})` : ''}. Reset Emergency Stop in Computer Use settings before invoking @computer-use.`;
      opts.emitError({ type: 'error', message }); return null;
    }
    if (!agent || !agentHasAnyComputerPermission(agent)) {
      opts.emitError({ type: 'error', message: `Agent "${opts.botName}" is not authorized for Computer Use. Grant permissions in Computer Use → Permissions.` }); return null;
    }
    if (deskMcpManager.isInstalled() && !deskMcpManager.isConnected()) { try { await computerUseService.start(); } catch { /* report discovered tools */ } }
    const names = computerUseService.listTools().map((tool) => tool.name).join(', ');
    opts.emitToolStep({ id: `cu-cmd-${Date.now()}`, kind: 'tool_call', title: '@computer-use', text: `Explicit Computer Use invocation active (${computerUseService.getSettings().mode}). Task: ${command.task.slice(0, 140)}`, status: 'done', timestamp: Date.now() });
    extraBlocks.push(`[EXPLICIT @computer-use INVOCATION]\nFollow OBSERVE -> PLAN -> ACT -> VERIFY using ONLY real available tools: ${names || '(none discovered)'}.\nDo NOT invent tool names or claim an action succeeded without post-action evidence.\nRequested desktop task: ${command.task}`);
    if (isPresentationRequest(command.task)) {
      opts.emitToolStep({ id: `cu-pres-${Date.now()}`, kind: 'tool_call', title: 'Presentation Design Engine', text: 'Detected presentation request — automatically activating planning, layout engine, effects, and mandatory Visual QA.', status: 'done', timestamp: Date.now() });
      extraBlocks.push(buildPresentationDirective(command.task));
    }
  }

  const imageExtraction = extractImagePayloads(attachments);
  if (imageExtraction.errors.length) { opts.emitError({ type: 'error', message: imageExtraction.errors.join(' ') }); return null; }
  if (imageExtraction.images.length && opts.routeConfig.mode === 'manual' && opts.routeConfig.primary && !supportsVision(opts.routeConfig.primary.provider, opts.routeConfig.primary.modelId)) {
    const model = opts.routeConfig.primary;
    opts.emitError({ type: 'error', message: `Selected model "${model.provider}/${model.modelId}" does not support image inputs. Choose a vision-capable model or switch to Auto Fallback.` }); return null;
  }
  const autoResearch = (isPresentationRequest(lastUserText) || isDocumentRequest(lastUserText)) && /\b(?:latest|newest|current|recent|price|pricing|availability|features?|release|version|202[4-9]|today|najnowsz|aktualn|cena|cen|dostępno|funkcj|premier|wydan|ChatGPT|OpenAI|Google|Microsoft|Apple|NVIDIA|Tesla)\b/i.test(lastUserText);
  const toolResult = await runMentionedTools({ text: lastUserText, attachments, db: opts.db, emitStep: opts.emitToolStep, forceWebSearch: autoResearch, agent, signal: opts.signal });
  if (toolResult.error) { opts.emitError({ type: 'error', message: toolResult.error }); return null; }
  if (toolResult.contextBlock) extraBlocks.push(toolResult.contextBlock);
  const plan = planToolRouting({ text: lastUserText, agent, hasAttachments: attachments.length > 0, explicitMentions: parseToolMentions(lastUserText) });
  const isPres = plan.requiresPresentation || isPresentationRequest(command.invoked ? command.task : lastUserText);
  const presentationRequirements = isPres
    ? extractPresentationRequirements(command.invoked ? command.task : lastUserText, toolResult.contextBlock ?? undefined)
    : undefined;
  if (presentationRequirements?.requestedSlideCount && presentationRequirements.requestedSlideCount >= 15) {
    opts.routeConfig.params.maxTokens = Math.max(
      opts.routeConfig.params.maxTokens,
      presentationRequirements.requestedSlideCount >= 20 ? 32768 : 16384,
    );
  }
  if (isPres) {
    extraBlocks.push(buildGroundingContextBlock(toolResult.contextBlock));
  }
  const taskText = command.invoked ? command.task : lastUserText;
  const isDocReq = isDocumentRequest(taskText);
  const artifactIntent = detectArtifactIntent(taskText);
  if (artifactIntent.isArtifactRequest && artifactIntent.directiveBlock) {
    extraBlocks.push(artifactIntent.directiveBlock);
  }
  const isLearningReq = /\b(?:quiz|test|pytani[ae]|fiszk[ia]|flashcards?|deck|tali[ae])\b/i.test(taskText);
  if (isDocReq || isLearningReq) {
    opts.routeConfig.params.maxTokens = Math.max(opts.routeConfig.params.maxTokens, 16384);
  }
  if (isDocReq) {
    extraBlocks.push(buildDocumentDirective(taskText, toolResult.contextBlock));
  }
  if (plan.steps.length) {
    emitRoutingSteps(plan, opts.emitToolStep);
    if (plan.promptBlock) extraBlocks.push(plan.promptBlock);
    if (plan.requiresPresentation && !command.invoked) extraBlocks.push(buildPresentationDirective(lastUserText, presentationRequirements));
    if (plan.selectedToolIds.includes('notebooklm')) extraBlocks.push(buildNotebookLmDirective(command.invoked ? command.task : lastUserText));
    if (plan.selectedToolIds.includes('gemini')) extraBlocks.push(buildGeminiDirective(command.invoked ? command.task : lastUserText));
    if (plan.selectedToolIds.includes('video_editing') || plan.selectedToolIds.includes('davinci_resolve')) {
      extraBlocks.push(buildVideoEditingDirective(command.invoked ? command.task : lastUserText));
    }
  }
  const attachmentBlock = formatAttachmentsForPrompt(attachments, { omitInlineImages: imageExtraction.images.length > 0 });
  if (attachmentBlock) extraBlocks.push(attachmentBlock);
  const isInteractiveHtmlRequest =
    !isDocReq &&
    !isPres &&
    /\b(kalkulator|interaktywn\w*\s+(?:stron|aplikacj|narzędzi|html)|single-file\s+html|aplikacj\w*\s+html)\b/i.test(lastUserText);
  const canvasBlock = (Boolean(opts.body.canvasMode) || isInteractiveHtmlRequest)
    ? [
        '## CANVAS LIVE PREVIEW & INTERACTIVE HTML QUALITY STANDARD',
        'Generate a complete, aesthetic, responsive, self-contained single-file HTML+CSS+JS application inside ONE fenced ```html code block (or saved as a .html file if explicitly requested).',
        '- Styling: Tailwind CSS CDN (`https://cdn.tailwindcss.com`) + Google Fonts (`Inter`), clean modern visual hierarchy, generous spacing, smooth hover/focus states, responsive mobile/desktop grid.',
        '- Interactivity: use sliders (`<input type="range">`) synced with numeric inputs and quick preset buttons.',
        '- Real live math: compute all outputs dynamically on every input change; include a comparison table and/or visual chart (inline SVG, Canvas, or Chart.js CDN).',
        '- UX hygiene: use styled toast notifications instead of `alert()`/`prompt()`, persist state in `localStorage`, ZERO placeholders ("TODO", "Lorem ipsum", empty functions), and NO external bundlers/builds so it runs immediately in `<iframe sandbox="allow-scripts" srcDoc>`.',
        '- Keep explanatory text brief outside the code block.',
      ].join('\n')
    : null;
  const MCP_MEDIA_KEYWORD_RE =
    /\b(plik|folder|uruchom|zapisz|okno|ekran|kliknij|pptx|docx|pdf|grafik\w*|obraz\w*|zdjęci\w*|zdjeci\w*|wideo|rolk\w*|flow|nano\s*banana|omni|veo|notebooklm|notatnik\w*|obsidian\w*|github|gmail|drive|calendar|docs|sheets|telegram|youtube|playwright|mcp)\b/i;
  const MCP_SPECIALIST_BOT_IDS = new Set([
    'flow-director',
    'atlas-researcher',
    'knowledge-keeper',
    'inbox-manager',
    'school-tutor',
    'forge-coder',
    'nexus-orchestrator',
  ]);
  const shouldInjectComputerUse =
    command.invoked ||
    plan.requiresComputerUse ||
    plan.requiresPresentation ||
    MCP_MEDIA_KEYWORD_RE.test(lastUserText) ||
    Boolean(agent?.id && MCP_SPECIALIST_BOT_IDS.has(agent.id));
  const computerBlock =
    shouldInjectComputerUse && !killSwitch.isStopped() && agent
      ? buildComputerUsePromptBlock(agent, { guiOnly: plan.guiOnly })
      : null;
  const systemMessages = injectSystemBlocks(opts.rawMessages, [...opts.systemBlocks, computerBlock, canvasBlock]);
  const messages = appendToLastUser(systemMessages, extraBlocks);
  if (!imageExtraction.images.length) return { messages, systemMessages, routingPlan: plan, explicitComputerUse: command.invoked, presentationRequirements, artifactIntent };
  const reversedIndex = [...messages].reverse().findIndex((message) => message.role === 'user');
  if (reversedIndex < 0) return { messages, systemMessages, routingPlan: plan, explicitComputerUse: command.invoked, presentationRequirements, artifactIntent };
  const target = messages.length - 1 - reversedIndex;
  return { messages: messages.map((message, i) => i === target ? { ...message, images: imageExtraction.images } : message), systemMessages, routingPlan: plan, explicitComputerUse: command.invoked, presentationRequirements, artifactIntent };
}

