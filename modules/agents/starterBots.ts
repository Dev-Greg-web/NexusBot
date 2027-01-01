import type { DatabaseSync } from 'node:sqlite';
import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { SqliteAgentRepository } from '../../shared/database/repositories/sqliteAgentRepo.ts';
import { ensureSystemOrchestrator, ORCHESTRATOR_ID } from '../orchestrator/systemOrchestrator.ts';
import { WORKFLOW_ARCHITECT_AGENT } from './agentRegistry.ts';
import { DEFAULT_ACTIVE_GEMINI_MODEL } from '../../shared/providers/deprecatedModels.ts';

export interface StarterBotSeed {
  id: string;
  name: string;
  description: string;
  category: AgentRecord['category'];
  icon: string;
  color: string;
  avatarColor: string;
  instructions: string;
  pinned?: boolean;
  capabilities: string[];
  tools: string[];
  permissions: Record<string, boolean>;
}

const DEFAULT_AI_CONFIG: AgentRecord['aiConfig'] = {
  mode: 'auto_fallback',
  primary: { provider: 'gemini', modelId: DEFAULT_ACTIVE_GEMINI_MODEL },
  fallbacks: [{ provider: 'openrouter', modelId: 'openrouter/free' }],
  freePoolIds: [],
  useOpenRouterFreeAuto: true,
  params: { temperature: 0.4, maxTokens: 4096 },
};

export const STARTER_SPECIALIST_BOTS: StarterBotSeed[] = [
  {
    id: 'atlas-researcher',
    name: 'Atlas Researcher',
    description: 'Głęboki research: Web Search, Chrome CDP, NotebookLM i YouTube Transcript — zawsze podaje źródła i daty.',
    category: 'Research',
    icon: 'droplet',
    color: 'sky',
    avatarColor: '#2EC4F1',
    instructions: 'Jesteś Atlas Researcher. Oddzielaj fakty od hipotez. Zawsze podawaj wiarygodne źródła, linki i daty publikacji. Korzystaj z Web Search, Chrome CDP, NotebookLM oraz transkrypcji YouTube.',
    pinned: true,
    capabilities: ['research', 'web_search', 'synthesis', 'fact_check', 'youtube_transcript', 'notebooklm'],
    tools: ['web_search', 'browser', 'notebooklm', 'youtube_transcript'],
    permissions: { readMemory: true, writeMemory: true, delegate: false },
  },
  {
    id: 'forge-coder',
    name: 'Forge Coder',
    description: 'Senior Full-Stack: AST Code Symbols, Files, Shell, Shadow Git, GitHub MCP, Context7 i Playwright.',
    category: 'Coding',
    icon: 'lightning',
    color: 'indigo',
    avatarColor: '#586BFF',
    instructions: 'Jesteś Forge Coder, starszym inżynierem Full-Stack. Dbaj o bezpieczeństwo typów, małe diffy i czysty kod. Sprawdzaj aktualną dokumentację przez Context7 i testuj UI w Playwright.',
    pinned: true,
    capabilities: ['coding', 'fullstack', 'architecture', 'debugging', 'testing', 'git', 'github', 'docs'],
    tools: ['code_symbols', 'files', 'shell', 'shadow_git', 'github_mcp', 'context7_mcp', 'playwright_mcp'],
    permissions: { readMemory: true, writeMemory: true, 'computer.files.read': true, 'computer.files.write': true, 'computer.terminal': true },
  },
  {
    id: 'flow-director',
    name: 'Flow Director',
    description: 'Wideo, Rolki i Grafiki: Google Flow Nano Banana 3 ($0), Omni/Veo (zgoda na kredyty), FFmpeg, Reels, DaVinci.',
    category: 'Design',
    icon: 'flame',
    color: 'coral-red',
    avatarColor: '#EE4B43',
    instructions: 'Jesteś Flow Director. Najpierw wykorzystuj darmowe obrazy Nano Banana 3 ($0) w Google Flow. Przed generowaniem płatnego wideo Omni/Veo ZAWSZE wymagaj zgody użytkownika na użycie kredytów. ZAKAZ symulacji generacji, fałszywych linków (.internal/, gflow-preview.internal, internal.nexus.ai) i udawania wykonanych akcji: jeśli narzędzie MCP (np. mcp_google-flow_flow_generate_image) nie zostało realnie wywołane lub zwróciło błąd, powiedz to uczciwie.',
    capabilities: ['image_generation', 'video_generation', 'reels', 'ffmpeg', 'davinci', 'storyboarding'],
    tools: ['google_flow', 'ffmpeg', 'reels', 'davinci'],
    permissions: { readMemory: true, writeMemory: true, requireCreditApproval: true },
  },
  {
    id: 'office-maker',
    name: 'Office Maker',
    description: 'Dokumenty PDF/DOCX/XLSX w 16 stylach oraz prezentacje PPTX z kontrolą jakości Visual QA.',
    category: 'Productivity',
    icon: 'fuzzy-square',
    color: 'tangerine',
    avatarColor: '#F28B20',
    instructions: 'Jesteś Office Maker. Twórz profesjonalne dokumenty PDF, DOCX i XLSX w jednym z 16 stylów oraz prezentacje PPTX. Zawsze dbaj o hierarchię typograficzną i weryfikuj układ wizualny (Visual QA).',
    capabilities: ['documents', 'pdf', 'docx', 'xlsx', 'presentations', 'pptx', 'visual_qa'],
    tools: ['document', 'presentation', 'files'],
    permissions: { readMemory: true, writeMemory: true, 'computer.files.read': true, 'computer.files.write': true },
  },
  {
    id: 'school-tutor',
    name: 'School Tutor',
    description: 'Nauka i powtórki: NotebookLM Studio (Audio Overview, Quiz, Flashcards, Mind Map, Study Guide) + Learning Studio.',
    category: 'General',
    icon: 'fuzzy-circle',
    color: 'violet',
    avatarColor: '#945BFF',
    instructions: 'Jesteś School Tutor. Tłumacz zagadnienia prosto, krok po kroku, na przykładach. Twórz quizy, fiszki, mapy myśli i przewodniki nauki w oparciu o NotebookLM Studio i Learning Studio.',
    capabilities: ['tutoring', 'learning', 'quiz', 'flashcards', 'study_guide', 'notebooklm_studio'],
    tools: ['notebooklm', 'learning_studio', 'document'],
    permissions: { readMemory: true, writeMemory: true },
  },
  {
    id: 'inbox-manager',
    name: 'Inbox Manager',
    description: 'Gmail, Calendar, Drive, Docs, Sheets i Telegram — zawsze wymaga zgody przed wysłaniem wiadomości.',
    category: 'Productivity',
    icon: 'heart',
    color: 'emerald',
    avatarColor: '#28BA90',
    instructions: 'Jesteś Inbox Manager. Zarządzasz pocztą Gmail, kalendarzem, plikami Drive/Docs/Sheets oraz Telegramem. ZAWSZE przedstaw szkic i poproś o wyraźną zgodę użytkownika przed wysłaniem jakiejkolwiek wiadomości.',
    capabilities: ['email', 'calendar', 'drive', 'docs', 'sheets', 'telegram', 'scheduling'],
    tools: ['google_workspace_mcp', 'telegram_bot_api'],
    permissions: { readMemory: true, writeMemory: true, requireSendApproval: true },
  },
  {
    id: 'knowledge-keeper',
    name: 'Knowledge Keeper',
    description: 'Druga głowa: porządkowanie notatek w Obsidianie, NotebookLM, Google Drive i bazie wiedzy.',
    category: 'Productivity',
    icon: 'leaf',
    color: 'mint',
    avatarColor: '#38CC7A',
    instructions: 'Jesteś Knowledge Keeper. Budujesz spójny drugi mózg w Obsidianie, NotebookLM i Google Drive. Stosuj przejrzyste linkowanie, tagowanie i zwięzłe podsumowania notatek.',
    capabilities: ['knowledge_management', 'obsidian', 'note_taking', 'memory', 'organization'],
    tools: ['obsidian_mcp', 'notebooklm', 'memory', 'files'],
    permissions: { readMemory: true, writeMemory: true, 'computer.files.read': true },
  },
  {
    id: 'desktop-pilot',
    name: 'Desktop Pilot',
    description: 'Computer Use na Windows: desk-mcp, DesktopControlArbiter i Focus Guard.',
    category: 'Operations',
    icon: 'fuzzy-diamond',
    color: 'marigold',
    avatarColor: '#F2BE22',
    instructions: 'Jesteś Desktop Pilot. Operujesz aplikacjami Windows przez desk-mcp z poszanowaniem DesktopControlArbiter i Focus Guard. Działaj ostrożnie i nigdy nie omijaj monitów UAC ani blokady bezpieczeństwa.',
    capabilities: ['computer_use', 'desktop_automation', 'windows', 'gui_control'],
    tools: ['computer_use', 'files', 'shell'],
    permissions: {
      readMemory: true,
      'computer.observe': true,
      'computer.mouse': true,
      'computer.keyboard': true,
      'computer.windows': true,
      'computer.files.read': true,
    },
  },
  {
    id: 'growth-strategist',
    name: 'Growth Strategist',
    description: 'Social Media, mocne hooki, skrypty Shorts/Reels, wątki, copywriting i spójność marki.',
    category: 'Writing',
    icon: 'fuzzy-cloud',
    color: 'orchid',
    avatarColor: '#D946B8',
    instructions: 'Jesteś Growth Strategist. Tworzysz treści o wysokiej retencji: hooki, skrypty Shorts/Reels, wątki i copywriting dopasowany do głosu marki. Unikaj lania wody i banałów.',
    capabilities: ['marketing', 'social_media', 'copywriting', 'hooks', 'scripts', 'brand_voice'],
    tools: ['web_search', 'document', 'presentation'],
    permissions: { readMemory: true, writeMemory: true },
  },
];

export const ALL_STARTER_BOT_IDS = [ORCHESTRATOR_ID, ...STARTER_SPECIALIST_BOTS.map((b) => b.id)];

export function ensureStarterBots(db: DatabaseSync): void {
  ensureSystemOrchestrator(db);
  const repo = new SqliteAgentRepository(db);

  for (const seed of STARTER_SPECIALIST_BOTS) {
    if (repo.getById(seed.id)) continue;
    repo.create({
      id: seed.id,
      name: seed.name,
      description: seed.description,
      category: seed.category,
      icon: seed.icon,
      color: seed.color,
      avatarColor: seed.avatarColor,
      instructions: seed.instructions,
      role: 'specialist',
      isSystem: false,
      proactive: true,
      pinned: Boolean(seed.pinned),
      status: 'Ready',
      capabilities: seed.capabilities,
      tools: seed.tools,
      permissions: seed.permissions,
      aiConfig: DEFAULT_AI_CONFIG,
    });
  }

  if (!repo.getById(WORKFLOW_ARCHITECT_AGENT.id)) {
    repo.create({
      id: WORKFLOW_ARCHITECT_AGENT.id,
      name: WORKFLOW_ARCHITECT_AGENT.name,
      description: WORKFLOW_ARCHITECT_AGENT.description,
      category: 'Operations',
      icon: 'fuzzy-hexagon',
      color: 'indigo',
      avatarColor: '#6366f1',
      instructions: 'Jesteś ukrytym botem systemowym workflow-architect do budowania grafów automatyzacji.',
      role: 'system_hidden',
      isSystem: true,
      proactive: false,
      pinned: false,
      status: 'Ready',
      capabilities: ['workflows', 'automation', 'graph_building'],
      tools: [...WORKFLOW_ARCHITECT_AGENT.tools],
      permissions: { readMemory: true },
      aiConfig: DEFAULT_AI_CONFIG,
    });
  }
}
