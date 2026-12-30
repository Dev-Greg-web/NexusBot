import type {
  Bot,
  BotCategory,
  BotColorPresetId,
  BotIconId,
  BotStatus,
  ClayMascotId,
  FuzzyMascotId,
} from '../types/bot';

export interface MascotColorPreset {
  id: BotColorPresetId;
  label: string;
  hex: string;
}

// Two balanced rows of 9 swatches for the dark-mode color selector
export const MASCOT_COLOR_PRESETS: MascotColorPreset[] = [
  // Row 1
  { id: 'coral-red', label: 'Coral Red', hex: '#EE4B43' },
  { id: 'vermilion', label: 'Vermilion', hex: '#E55A3C' },
  { id: 'tangerine', label: 'Tangerine', hex: '#F28B20' },
  { id: 'marigold', label: 'Marigold', hex: '#F2BE22' },
  { id: 'lime', label: 'Lime', hex: '#88CC28' },
  { id: 'mint', label: 'Mint', hex: '#38CC7A' },
  { id: 'emerald', label: 'Emerald', hex: '#28BA90' },
  { id: 'sky', label: 'Sky Blue', hex: '#2EC4F1' },
  { id: 'azure', label: 'Azure', hex: '#3B90FF' },
  // Row 2
  { id: 'indigo', label: 'Indigo', hex: '#3A4FB5' },
  { id: 'cobalt', label: 'Periwinkle', hex: '#586BFF' },
  { id: 'violet', label: 'Violet', hex: '#945BFF' },
  { id: 'orchid', label: 'Orchid', hex: '#D946B8' },
  { id: 'rose', label: 'Pink', hex: '#F4729C' },
  { id: 'crimson', label: 'Crimson', hex: '#B42A48' },
  { id: 'bronze', label: 'Bronze', hex: '#9A633A' },
  { id: 'sand', label: 'Sand', hex: '#D8C292' },
  { id: 'cloud-white', label: 'Cloud White', hex: '#E8ECF2' },
];

export interface BotIconDefinition {
  id: BotIconId;
  label: string;
  group: 'clay' | 'fuzzy';
  defaultColor: BotColorPresetId;
}

export const CLAY_MASCOTS: BotIconDefinition[] = [
  { id: 'cloud', label: 'Cloud', group: 'clay', defaultColor: 'cloud-white' },
  { id: 'droplet', label: 'Droplet', group: 'clay', defaultColor: 'sky' },
  { id: 'star', label: 'Star', group: 'clay', defaultColor: 'marigold' },
  { id: 'heart', label: 'Heart', group: 'clay', defaultColor: 'rose' },
  { id: 'lightning', label: 'Lightning', group: 'clay', defaultColor: 'tangerine' },
  { id: 'flame', label: 'Flame', group: 'clay', defaultColor: 'coral-red' },
  { id: 'ghost', label: 'Ghost', group: 'clay', defaultColor: 'violet' },
  { id: 'leaf', label: 'Leaf', group: 'clay', defaultColor: 'mint' },
];

export const FUZZY_MASCOTS: BotIconDefinition[] = [
  { id: 'fuzzy-circle', label: 'Orb', group: 'fuzzy', defaultColor: 'violet' },
  { id: 'fuzzy-square', label: 'Cube', group: 'fuzzy', defaultColor: 'coral-red' },
  { id: 'fuzzy-diamond', label: 'Rhombus', group: 'fuzzy', defaultColor: 'azure' },
  { id: 'fuzzy-triangle', label: 'Peak', group: 'fuzzy', defaultColor: 'lime' },
  { id: 'fuzzy-hexagon', label: 'Hex', group: 'fuzzy', defaultColor: 'orchid' },
  { id: 'fuzzy-pentagon', label: 'Pentagon', group: 'fuzzy', defaultColor: 'sky' },
  { id: 'fuzzy-oval', label: 'Pebble', group: 'fuzzy', defaultColor: 'vermilion' },
  { id: 'fuzzy-capsule', label: 'Pill', group: 'fuzzy', defaultColor: 'tangerine' },
  { id: 'fuzzy-cloud', label: 'Plush Cloud', group: 'fuzzy', defaultColor: 'violet' },
];

export const BOT_ICONS: BotIconDefinition[] = [...CLAY_MASCOTS, ...FUZZY_MASCOTS];

const FUZZY_ID_SET = new Set<string>(FUZZY_MASCOTS.map((m) => m.id));
export function isFuzzyMascot(id: BotIconId): id is FuzzyMascotId {
  return FUZZY_ID_SET.has(id);
}
export function isClayMascot(id: BotIconId): id is ClayMascotId {
  return !FUZZY_ID_SET.has(id);
}

export const BOT_CATEGORIES: BotCategory[] = [
  'General',
  'Coding',
  'Research',
  'Writing',
  'Productivity',
  'Design',
  'Operations',
];

export const BOT_STATUSES: BotStatus[] = ['Ready', 'Draft', 'Paused'];

export const SEED_BOTS: Bot[] = [
  {
    id: 'nexus-orchestrator',
    name: 'NEXUS Core',
    description: 'Centralny orchestrator systemowy — planuje, deleguje zadania do specjalistów i weryfikuje wyniki.',
    category: 'Operations',
    icon: 'star',
    color: 'azure',
    avatarColor: '#22d3ee',
    instructions:
      'Jesteś NEXUS Core, chronionym orchestratorem systemu. Planuj, dobieraj specjalistów, deleguj tylko wtedy gdy wnosi to wartość i weryfikuj końcowe wyniki.',
    role: 'system_orchestrator',
    isSystem: true,
    proactive: true,
    status: 'Ready',
    pinned: true,
    capabilities: ['orchestration', 'planning', 'delegation', 'verification', 'coordination', 'computer_use', 'general'],
    tools: ['files', 'memory', 'system_info', 'web_search', 'code_runner', 'computer_use'],
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-28T14:00:00.000Z',
  },
  {
    id: 'atlas-researcher',
    name: 'Atlas Researcher',
    description: 'Głęboki research: Web Search, Chrome CDP, NotebookLM i YouTube Transcript — zawsze podaje źródła i daty.',
    category: 'Research',
    icon: 'droplet',
    color: 'sky',
    avatarColor: '#2EC4F1',
    instructions:
      'Jesteś Atlas Researcher. Oddzielaj fakty od hipotez. Zawsze podawaj wiarygodne źródła, linki i daty publikacji. Korzystaj z Web Search, Chrome CDP, NotebookLM oraz transkrypcji YouTube.',
    status: 'Ready',
    pinned: true,
    capabilities: ['research', 'web_search', 'synthesis', 'fact_check', 'youtube_transcript', 'notebooklm'],
    tools: ['web_search', 'browser', 'notebooklm', 'youtube_transcript'],
    createdAt: '2026-12-10T09:05:00.000Z',
    updatedAt: '2026-12-28T14:00:00.000Z',
  },
  {
    id: 'forge-coder',
    name: 'Forge Coder',
    description: 'Senior Full-Stack: AST Code Symbols, Files, Shell, Shadow Git, GitHub MCP, Context7 i Playwright.',
    category: 'Coding',
    icon: 'lightning',
    color: 'indigo',
    avatarColor: '#586BFF',
    instructions:
      'Jesteś Forge Coder, starszym inżynierem Full-Stack. Dbaj o bezpieczeństwo typów, małe diffy i czysty kod. Sprawdzaj aktualną dokumentację przez Context7 i testuj UI w Playwright.',
    status: 'Ready',
    pinned: true,
    capabilities: ['coding', 'fullstack', 'architecture', 'debugging', 'testing', 'git', 'github', 'docs'],
    tools: ['code_symbols', 'files', 'shell', 'shadow_git', 'github_mcp', 'context7_mcp', 'playwright_mcp'],
    createdAt: '2026-12-10T09:10:00.000Z',
    updatedAt: '2026-12-28T14:00:00.000Z',
  },
  {
    id: 'flow-director',
    name: 'Flow Director',
    description: 'Wideo, Rolki i Grafiki: Google Flow Nano Banana 3 ($0), Omni/Veo (zgoda na kredyty), FFmpeg, Reels, DaVinci.',
    category: 'Design',
    icon: 'flame',
    color: 'coral-red',
    avatarColor: '#EE4B43',
    instructions:
      'Jesteś Flow Director. Najpierw wykorzystuj darmowe obrazy Nano Banana 3 ($0) w Google Flow. Przed generowaniem płatnego wideo Omni/Veo ZAWSZE wymagaj zgody użytkownika na użycie kredytów. ZAKAZ symulacji generacji, fałszywych linków (.internal/, gflow-preview.internal, internal.nexus.ai) i udawania wykonanych akcji: jeśli narzędzie MCP (np. mcp_google-flow_flow_generate_image) nie zostało realnie wywołane lub zwróciło błąd, powiedz to uczciwie.',
    status: 'Ready',
    pinned: false,
    capabilities: ['image_generation', 'video_generation', 'reels', 'ffmpeg', 'davinci', 'storyboarding'],
    tools: ['google_flow', 'ffmpeg', 'reels', 'davinci'],
    createdAt: '2026-12-10T09:15:00.000Z',
    updatedAt: '2026-12-28T14:00:00.000Z',
  },
  {
    id: 'office-maker',
    name: 'Office Maker',
    description: 'Dokumenty PDF/DOCX/XLSX w 8 stylach oraz prezentacje PPTX z kontrolą jakości Visual QA.',
    category: 'Productivity',
    icon: 'fuzzy-square',
    color: 'tangerine',
    avatarColor: '#F28B20',
    instructions:
      'Jesteś Office Maker. Twórz profesjonalne dokumenty PDF, DOCX i XLSX w jednym z 8 stylów oraz prezentacje PPTX. Zawsze dbaj o hierarchię typograficzną i weryfikuj układ wizualny (Visual QA).',
    status: 'Ready',
    pinned: false,
    capabilities: ['documents', 'pdf', 'docx', 'xlsx', 'presentations', 'pptx', 'visual_qa'],
    tools: ['document', 'presentation', 'files'],
    createdAt: '2026-12-10T09:20:00.000Z',
    updatedAt: '2026-12-28T14:00:00.000Z',
  },
  {
    id: 'school-tutor',
    name: 'School Tutor',
    description: 'Nauka i powtórki: NotebookLM Studio (Audio Overview, Quiz, Flashcards, Mind Map, Study Guide) + Learning Studio.',
    category: 'General',
    icon: 'fuzzy-circle',
    color: 'violet',
    avatarColor: '#945BFF',
    instructions:
      'Jesteś School Tutor. Tłumacz zagadnienia prosto, krok po kroku, na przykładach. Twórz quizy, fiszki, mapy myśli i przewodniki nauki w oparciu o NotebookLM Studio i Learning Studio.',
    status: 'Ready',
    pinned: false,
    capabilities: ['tutoring', 'learning', 'quiz', 'flashcards', 'study_guide', 'notebooklm_studio'],
    tools: ['notebooklm', 'learning_studio', 'document'],
    createdAt: '2026-12-10T09:25:00.000Z',
    updatedAt: '2026-12-28T14:00:00.000Z',
  },
  {
    id: 'inbox-manager',
    name: 'Inbox Manager',
    description: 'Gmail, Calendar, Drive, Docs, Sheets i Telegram — zawsze wymaga zgody przed wysłaniem wiadomości.',
    category: 'Productivity',
    icon: 'heart',
    color: 'emerald',
    avatarColor: '#28BA90',
    instructions:
      'Jesteś Inbox Manager. Zarządzasz pocztą Gmail, kalendarzem, plikami Drive/Docs/Sheets oraz Telegramem. ZAWSZE przedstaw szkic i poproś o wyraźną zgodę użytkownika przed wysłaniem jakiejkolwiek wiadomości.',
    status: 'Ready',
    pinned: false,
    capabilities: ['email', 'calendar', 'drive', 'docs', 'sheets', 'telegram', 'scheduling'],
    tools: ['google_workspace_mcp', 'telegram_bot_api'],
    createdAt: '2026-12-10T09:30:00.000Z',
    updatedAt: '2026-12-28T14:00:00.000Z',
  },
  {
    id: 'knowledge-keeper',
    name: 'Knowledge Keeper',
    description: 'Druga głowa: porządkowanie notatek w Obsidianie, NotebookLM, Google Drive i bazie wiedzy.',
    category: 'Productivity',
    icon: 'leaf',
    color: 'mint',
    avatarColor: '#38CC7A',
    instructions:
      'Jesteś Knowledge Keeper. Budujesz spójny drugi mózg w Obsidianie, NotebookLM i Google Drive. Stosuj przejrzyste linkowanie, tagowanie i zwięzłe podsumowania notatek.',
    status: 'Ready',
    pinned: false,
    capabilities: ['knowledge_management', 'obsidian', 'note_taking', 'memory', 'organization'],
    tools: ['obsidian_mcp', 'notebooklm', 'memory', 'files'],
    createdAt: '2026-12-10T09:35:00.000Z',
    updatedAt: '2026-12-28T14:00:00.000Z',
  },
  {
    id: 'desktop-pilot',
    name: 'Desktop Pilot',
    description: 'Computer Use na Windows: desk-mcp, DesktopControlArbiter i Focus Guard.',
    category: 'Operations',
    icon: 'fuzzy-diamond',
    color: 'marigold',
    avatarColor: '#F2BE22',
    instructions:
      'Jesteś Desktop Pilot. Operujesz aplikacjami Windows przez desk-mcp z poszanowaniem DesktopControlArbiter i Focus Guard. Działaj ostrożnie i nigdy nie omijaj monitów UAC ani blokady bezpieczeństwa.',
    status: 'Ready',
    pinned: false,
    capabilities: ['computer_use', 'desktop_automation', 'windows', 'gui_control'],
    tools: ['computer_use', 'files', 'shell'],
    createdAt: '2026-12-10T09:40:00.000Z',
    updatedAt: '2026-12-28T14:00:00.000Z',
  },
  {
    id: 'growth-strategist',
    name: 'Growth Strategist',
    description: 'Social Media, mocne hooki, skrypty Shorts/Reels, wątki, copywriting i spójność marki.',
    category: 'Writing',
    icon: 'fuzzy-cloud',
    color: 'orchid',
    avatarColor: '#D946B8',
    instructions:
      'Jesteś Growth Strategist. Tworzysz treści o wysokiej retencji: hooki, skrypty Shorts/Reels, wątki i copywriting dopasowany do głosu marki. Unikaj lania wody i banałów.',
    status: 'Ready',
    pinned: false,
    capabilities: ['marketing', 'social_media', 'copywriting', 'hooks', 'scripts', 'brand_voice'],
    tools: ['web_search', 'document', 'presentation'],
    createdAt: '2026-12-10T09:45:00.000Z',
    updatedAt: '2026-12-28T14:00:00.000Z',
  },
];
