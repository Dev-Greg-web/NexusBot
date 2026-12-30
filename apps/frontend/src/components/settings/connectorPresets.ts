import type { ConnectorKind } from '../../utils/connectorsApi.ts';

export interface ConnectorPreset {
  id: string;
  name: string;
  icon: string;
  description: string;
  kind: ConnectorKind;
  config: Record<string, unknown>;
  secretLabel?: string;
  secretKey?: string;
  requiresCwd?: boolean;
  setupHint?: string;
}

export const CONNECTOR_PRESETS: ConnectorPreset[] = [
  {
    id: 'notebooklm',
    name: 'NotebookLM MCP',
    icon: '📓',
    description: 'Podcasty, Study Guide, FAQ, quizy i fiszki z dokumentów.',
    kind: 'mcp_stdio',
    config: { command: 'npx', args: ['-y', 'notebooklm-mcp-server', 'start'] },
    setupHint: 'Przed pierwszym użyciem uruchom w terminalu: npx notebooklm-mcp-server auth',
  },
  {
    id: 'google-flow',
    name: 'Google Flow (gflow)',
    icon: '🎬',
    description: 'Obrazy Nano Banana ($0) i wideo Flow (wymaga zgody).',
    kind: 'mcp_stdio',
    config: { command: 'python', args: ['tools/mcp_server.py'] },
    requiresCwd: true,
    setupHint: 'Podaj ścieżkę do lokalnego folderu repozytorium google-flow-kit.',
  },
  {
    id: 'github',
    name: 'GitHub MCP',
    icon: '🐙',
    description: 'Repozytoria, PR-y, issue i diffy kodu.',
    kind: 'mcp_stdio',
    config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] },
    secretLabel: 'GitHub Personal Access Token',
    secretKey: 'GITHUB_PERSONAL_ACCESS_TOKEN',
  },
  {
    id: 'google-drive',
    name: 'Google Drive / Docs',
    icon: '📄',
    description: 'Eksport i odczyt dokumentów Google Docs/Sheets.',
    kind: 'mcp_stdio',
    config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-gdrive'] },
    secretLabel: 'Google OAuth Token',
    secretKey: 'GDRIVE_ACCESS_TOKEN',
  },
  {
    id: 'notion',
    name: 'Notion',
    icon: '📝',
    description: 'Strony, bazy danych i notatki w Notion.',
    kind: 'mcp_stdio',
    config: { command: 'npx', args: ['-y', '@notionhq/notion-mcp-server'] },
    secretLabel: 'Notion Integration Token',
    secretKey: 'NOTION_API_KEY',
  },
  {
    id: 'slack',
    name: 'Slack',
    icon: '💬',
    description: 'Kanały, wątki i wiadomości zespołowe.',
    kind: 'mcp_stdio',
    config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-slack'] },
    secretLabel: 'Slack Bot Token',
    secretKey: 'SLACK_BOT_TOKEN',
  },
  {
    id: 'brave-search',
    name: 'Brave Search',
    icon: '🦁',
    description: 'Szybkie wyszukiwanie WWW bez trackerów.',
    kind: 'mcp_stdio',
    config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-brave-search'] },
    secretLabel: 'Brave Search API Key',
    secretKey: 'BRAVE_API_KEY',
  },
];
