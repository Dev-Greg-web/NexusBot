import { DEFAULT_ACTIVE_GEMINI_MODEL } from '../shared/providers/deprecatedModels.ts';

export interface DemoBotSeed {
  id: string;
  name: string;
  roleTitle: string;
  description: string;
  systemPrompt: string;
  avatarEmoji: string;
  color: string;
  primaryProvider: 'gemini' | 'openrouter';
  primaryModelId: string;
}

export const DEMO_BOTS: DemoBotSeed[] = [
  {
    id: 'demo-bot-research',
    name: 'Atlas Research',
    roleTitle: 'Analityk rynku i źródeł',
    description: 'Zbiera fakty, porównuje źródła i przygotowuje syntetyczne briefingi.',
    systemPrompt: 'Jesteś rzetelnym analitykiem research. Odpowiadasz zwięźle po polsku i podajesz konkretne liczby.',
    avatarEmoji: '🔎',
    color: '#0ea5e9',
    primaryProvider: 'gemini',
    primaryModelId: DEFAULT_ACTIVE_GEMINI_MODEL,
  },
  {
    id: 'demo-bot-strategy',
    name: 'Vega Strategy',
    roleTitle: 'Strateg produktu i ROI',
    description: 'Modeluje scenariusze biznesowe, KPI i plany wdrożenia.',
    systemPrompt: 'Jesteś strategiem produktowym. Tworzysz praktyczne rekomendacje z priorytetami i miarami sukcesu.',
    avatarEmoji: '📈',
    color: '#8b5cf6',
    primaryProvider: 'gemini',
    primaryModelId: DEFAULT_ACTIVE_GEMINI_MODEL,
  },
  {
    id: 'demo-bot-docs',
    name: 'Scribe Docs',
    roleTitle: 'Redaktor dokumentów',
    description: 'Tworzy raporty PDF, DOCX oraz interaktywne kalkulatory HTML.',
    systemPrompt: 'Jesteś redaktorem raportów wykonawczych. Piszesz klarownym, rzeczowym językiem polskim.',
    avatarEmoji: '📄',
    color: '#10b981',
    primaryProvider: 'gemini',
    primaryModelId: DEFAULT_ACTIVE_GEMINI_MODEL,
  },
  {
    id: 'demo-bot-qa',
    name: 'Sentinel QA',
    roleTitle: 'Audytor jakości',
    description: 'Weryfikuje spójność danych, ryzyka i luki w dokumentacji.',
    systemPrompt: 'Jesteś audytorem jakości. Szukasz ryzyk, nieścisłości oraz brakujących założeń.',
    avatarEmoji: '🛡️',
    color: '#f59e0b',
    primaryProvider: 'openrouter',
    primaryModelId: 'openrouter/free',
  },
  {
    id: 'demo-bot-tutor',
    name: 'Mentor Edu',
    roleTitle: 'Trener wiedzy',
    description: 'Zamienia raporty w poradniki nauki, quizy i fiszki SM-2.',
    systemPrompt: 'Jesteś mentorem edukacyjnym. Tłumaczysz trudne zagadnienia prosto, z przykładami.',
    avatarEmoji: '🎓',
    color: '#ec4899',
    primaryProvider: 'gemini',
    primaryModelId: DEFAULT_ACTIVE_GEMINI_MODEL,
  },
];

export const DEMO_CHAT_MESSAGES = [
  {
    id: 'demo-msg-qa-1',
    agentId: 'demo-bot-research',
    chatKey: 'demo-thread-qa',
    role: 'user' as const,
    content: 'Jakie są 3 najważniejsze czynniki udanego wdrożenia automatyzacji AI w zespole produktowym?',
  },
  {
    id: 'demo-msg-qa-2',
    agentId: 'demo-bot-research',
    chatKey: 'demo-thread-qa',
    role: 'assistant' as const,
    provider: 'gemini',
    modelId: DEFAULT_ACTIVE_GEMINI_MODEL,
    content: [
      'Oto 3 kluczowe czynniki o najwyższym wpływie na zwrot z inwestycji:',
      '',
      '1. **Wąski przypadek użycia z mierzalnym KPI** — zacznij od jednego procesu (np. tygodniowy raport konkurencji) i mierz czas zaoszczędzony w roboczogodzinach.',
      '2. **Kontrola jakości i pętla human-in-the-loop** — automatyczna weryfikacja źródeł oraz zatwierdzenie publikacji eliminują kosztowne błędy.',
      '3. **Szablony i współdzielony kontekst** — stały format wyników (PDF/DOCX/JSON) pozwala szybko przenosić proces na kolejne zespoły.',
    ].join('\n'),
  },
  {
    id: 'demo-msg-dual-1',
    agentId: 'demo-bot-strategy',
    chatKey: 'demo-thread-dual-bot',
    role: 'user' as const,
    content: 'Porównaj model subskrypcji miesięcznej vs pay-as-you-go dla nowego produktu SaaS B2B.',
  },
  {
    id: 'demo-msg-dual-2',
    agentId: 'demo-bot-strategy',
    chatKey: 'demo-thread-dual-bot',
    role: 'assistant' as const,
    provider: 'gemini',
    modelId: DEFAULT_ACTIVE_GEMINI_MODEL,
    content: [
      '### Perspektywa Vega Strategy (Wzrost i przychód)',
      '- **Subskrypcja miesięczna**: przewidywalny MRR, prostszy onboarding dla działów zakupów i wyższy LTV przy stabilnym użyciu.',
      '- **Pay-as-you-go**: niższa bariera wejścia dla małych zespołów i lepsza monetyzacja klientów o wysokim wolumenie.',
      '',
      '### Perspektywa Sentinel QA (Ryzyko i koszty)',
      '- **Subskrypcja**: ryzyko przeciążenia API przy użytkownikach „power user” bez limitów fair-use.',
      '- **Pay-as-you-go**: ryzyko wahań przychodów i niepewności kosztowej po stronie klienta.',
      '',
      '### Synteza obu botów',
      'Rekomendowany jest **model hybrydowy**: przewidywalny abonament bazowy z pakietem użycia oraz przejrzyste rozliczenie nadwyżek z alertem budżetowym przy 80% i 100% limitu.',
    ].join('\n'),
  },
];

export const DEMO_WORKFLOWS = [
  {
    id: 'demo-wf-research-pdf-quiz',
    name: 'Research → PDF → Quiz',
    nodes: [
      { id: 'n1', type: 'trigger', title: 'Start ręczny', config: { mode: 'manual' }, position: { x: 80, y: 180 } },
      { id: 'n2', type: 'agent', title: 'Atlas Research', config: { botId: 'demo-bot-research', prompt: 'Przygotuj syntezę rynku dla tematu: {{topic}}.' }, position: { x: 360, y: 180 } },
      { id: 'n3', type: 'document', title: 'Dokument PDF', config: { docFormat: 'pdf', docTheme: 'midnight_cobalt', prompt: 'Utwórz raport PDF z wynikami dla {{topic}}.' }, position: { x: 680, y: 80 } },
      { id: 'n4', type: 'quiz', title: 'Quiz / Fiszki', config: { quizType: 'quiz', quizCount: 5, prompt: 'Utwórz quiz 5 pytań na temat {{topic}}.' }, position: { x: 680, y: 280 } },
    ],
    connections: [
      { id: 'c1', from: 'n1', to: 'n2' },
      { id: 'c2', from: 'n2', to: 'n3' },
      { id: 'c3', from: 'n2', to: 'n4' },
    ],
  },
  {
    id: 'demo-wf-weekly-kpi',
    name: 'Tygodniowy przegląd KPI',
    nodes: [
      { id: 'k1', type: 'trigger', title: 'Harmonogram (Pn 09:00)', config: { mode: 'schedule', cronExpr: '0 9 * * 1' }, position: { x: 80, y: 180 } },
      { id: 'k2', type: 'agent', title: 'Vega Strategy', config: { botId: 'demo-bot-strategy', prompt: 'Podsumuj odchylenia KPI i zaproponuj 3 działania na nowy tydzień.' }, position: { x: 380, y: 180 } },
      { id: 'k3', type: 'output', title: 'Powiadomienie zespołu', config: { target: 'notification' }, position: { x: 680, y: 180 } },
    ],
    connections: [
      { id: 'kc1', from: 'k1', to: 'k2' },
      { id: 'kc2', from: 'k2', to: 'k3' },
    ],
  },
];

export const DEMO_MISSION = {
  id: 'demo-msn-q4-audit',
  title: 'Audyt gotowości wdrożeniowej Q4',
  goalPrompt: 'Zbadaj proces onboardingu klientów B2B, wskaż wąskie gardła i przygotuj plan optymalizacji czasu wdrożenia o 30%.',
  agentId: 'demo-bot-strategy',
  executionMode: 'autonomous' as const,
  status: 'completed' as const,
  intervalMinutes: 15,
  maxIterations: 6,
  iterationCount: 4,
  tokenBudget: 80000,
  tokensUsed: 18420,
  finalReport: [
    '## 1. Streszczenie wykonawcze',
    'Misja zakończyła się pozytywnie po **4 iteracjach** (zużycie: **18 420 / 80 000 tokenów**). Zidentyfikowano 3 główne wąskie gardła w onboardingu B2B odpowiadające za **62% opóźnień**.',
    '',
    '## 2. Kluczowe ustalenia i metryki',
    '| Etap | Obecny czas | Cel po optymalizacji | Główna przyczyna opóźnień |',
    '| --- | ---: | ---: | --- |',
    '| Konfiguracja integracji | 4,2 dnia | 1,8 dnia | Brak gotowego checklistu uprawnień |',
    '| Migracja danych testowych | 3,1 dnia | 1,5 dnia | Ręczna walidacja plików CSV |',
    '| Szkolenie zespołu klienta | 2,7 dnia | 1,4 dnia | Jednolity scenariusz bez podziału ról |',
    '',
    '## 3. Plan wdrożenia (następne 14 dni)',
    '- **Dni 1–3**: Wdrożenie automatycznego walidatora CSV przed importem.',
    '- **Dni 4–8**: Publikacja samoobsługowej instrukcji konfiguracji oraz szablonu PDF.',
    '- **Dni 9–14**: Pilotaż na 5 nowych klientach i pomiar mediany czasu TTV (Time to Value).',
  ].join('\n'),
};

export const DEMO_SCHEDULES = [
  {
    triggerId: 'demo-trg-briefing',
    scheduleId: 'demo-sch-briefing',
    name: 'Poranny briefing rynkowy',
    cronExpr: '0 8 * * 1-5',
    timezone: 'Europe/Warsaw',
    targetAgentId: 'demo-bot-research',
    promptTemplate: 'Przygotuj krótkie podsumowanie najważniejszych zmian u konkurencji z ostatnich 24 godzin.',
  },
  {
    triggerId: 'demo-trg-kpi',
    scheduleId: 'demo-sch-kpi',
    name: 'Tygodniowy raport KPI produktu',
    cronExpr: '0 9 * * 1',
    timezone: 'Europe/Warsaw',
    targetAgentId: 'demo-bot-strategy',
    promptTemplate: 'Przeanalizuj kluczowe metryki aktywacji i retencji oraz wypisz 3 priorytety na ten tydzień.',
  },
];

export const DEMO_STUDY_GUIDE = {
  id: 'demo-sg-ai-workflows',
  title: 'Projektowanie niezawodnych workflow AI',
  topic: 'Architektura orkiestracji, walidacji wyników i kontroli kosztów',
  markdown: [
    '# Projektowanie niezawodnych workflow AI',
    '',
    '## Cele nauki',
    '- Zrozumiesz podział na kroki deterministyczne i kroki z udziałem modelu LLM.',
    '- Poznasz wzorce bezpiecznego fallbacku przy błędach 429 oraz limitach budżetu.',
    '- Nauczysz się weryfikować artefakty przed dostarczeniem ich użytkownikowi.',
    '',
    '## 3 zasady produkcyjnego workflow',
    '1. **Idempotentność** — każdy krok zapisuje wynik z jednoznacznym identyfikatorem uruchomienia.',
    '2. **Budżet i limity czasu** — ustawiaj `maxIterations`, `tokenBudget` oraz timeout na każde wywołanie zewnętrzne.',
    '3. **Walidacja wyjścia** — sprawdzaj schemat JSON, liczbę stron PDF i obecność polskich znaków przed zapisem do Media Vault.',
  ].join('\n'),
};
