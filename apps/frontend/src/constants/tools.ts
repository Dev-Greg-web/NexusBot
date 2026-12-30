export type ToolIconKey = 'computerius' | 'computer-use' | 'files' | 'memory' | 'web_search' | 'code_runner' | 'system_info';

export interface ToolDefinition {
  id: ToolIconKey;
  name: string;
  description: string;
  icon: ToolIconKey;
  enabled: boolean;
}

export const BUILTIN_TOOLS: ToolDefinition[] = [
  {
    id: 'computerius',
    name: 'computerius',
    description: 'Computerius orchestrator (notebooklm, gemini, video-editing, davinci-resolve, browser, desktop-control)',
    icon: 'computerius',
    enabled: true,
  },
  {
    id: 'computer-use',
    name: 'computer-use',
    description: 'Explicit Windows desktop automation via desk-mcp (alias to Computerius)',
    icon: 'computer-use',
    enabled: true,
  },
  {
    id: 'files',
    name: 'files',
    description: 'Analizuje pliki i obrazy załączone przyciskiem +',
    icon: 'files',
    enabled: true,
  },
  {
    id: 'memory',
    name: 'memory',
    description: 'Pobiera i pokazuje bieżącą wspólną Agent Memory',
    icon: 'memory',
    enabled: true,
  },
  {
    id: 'web_search',
    name: 'web_search',
    description: 'Dodaje kontekst wyszukiwania informacji dla modelu',
    icon: 'web_search',
    enabled: true,
  },
  {
    id: 'code_runner',
    name: 'code_runner',
    description: 'Wykonuje kod Python/JavaScript w izolowanym katalogu tymczasowym z limitem czasu i kontrolą bezpieczeństwa',
    icon: 'code_runner',
    enabled: true,
  },
  {
    id: 'system_info',
    name: 'system_info',
    description: 'Dołącza stan backendu, bazy SQLite i cooldownów',
    icon: 'system_info',
    enabled: true,
  },
];
