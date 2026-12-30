import type { ConnectorConfig, ConnectorKind } from './connectorTypes.ts';

export interface ConnectorCatalogSeed {
  id: string;
  name: string;
  description: string;
  kind: ConnectorKind;
  enabled: boolean;
  requireApproval: boolean;
  secretKeys: string[];
  config: ConnectorConfig;
}

export const TELEGRAM_OPENAPI_SPEC: Record<string, unknown> = {
  openapi: '3.0.3',
  info: { title: 'Telegram Bot API', version: '1.0.0' },
  paths: {
    '/bot{token}/sendMessage': {
      post: {
        operationId: 'sendMessage',
        summary: 'Wysyła wiadomość tekstową przez Telegram Bot API.',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['chat_id', 'text'],
                properties: {
                  chat_id: { type: 'string', description: 'ID czatu lub @username' },
                  text: { type: 'string', description: 'Treść wiadomości' },
                },
              },
            },
          },
        },
      },
    },
    '/bot{token}/getUpdates': {
      get: {
        operationId: 'getUpdates',
        summary: 'Pobiera najnowsze aktualizacje / wiadomości z bota.',
      },
    },
    '/bot{token}/sendDocument': {
      post: {
        operationId: 'sendDocument',
        summary: 'Wysyła dokument / plik do wskazanego czatu.',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['chat_id', 'document'],
                properties: {
                  chat_id: { type: 'string' },
                  document: { type: 'string', description: 'URL lub file_id dokumentu' },
                  caption: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
    '/bot{token}/sendPhoto': {
      post: {
        operationId: 'sendPhoto',
        summary: 'Wysyła zdjęcie / grafikę do wskazanego czatu.',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['chat_id', 'photo'],
                properties: {
                  chat_id: { type: 'string' },
                  photo: { type: 'string', description: 'URL lub file_id zdjęcia' },
                  caption: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
  },
};

export const CATALOG_CONNECTOR_SEEDS: ConnectorCatalogSeed[] = [
  {
    id: 'github-mcp',
    name: 'GitHub MCP',
    description: 'Repozytoria, pull requesty, issues, diffy kodu i wyszukiwanie w GitHub.',
    kind: 'mcp_stdio',
    enabled: false,
    requireApproval: true,
    secretKeys: ['GITHUB_PERSONAL_ACCESS_TOKEN'],
    config: {
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      envKeys: ['GITHUB_PERSONAL_ACCESS_TOKEN'],
    },
  },
  {
    id: 'google-workspace-mcp',
    name: 'Google Workspace MCP (Gmail, Drive, Calendar, Docs, Sheets)',
    description: 'Integracja z usługami Google: Gmail, Google Drive, Google Calendar, Google Docs oraz Google Sheets.',
    kind: 'mcp_stdio',
    enabled: false,
    requireApproval: true,
    secretKeys: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    config: {
      command: 'uvx',
      args: ['workspace-mcp'],
      envKeys: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    },
  },
  {
    id: 'context7-mcp',
    name: 'Context7 Docs MCP',
    description: 'Aktualna dokumentacja bibliotek i frameworków bez klucza API.',
    kind: 'mcp_stdio',
    enabled: false,
    requireApproval: false,
    secretKeys: [],
    config: {
      command: 'npx',
      args: ['-y', '@upstash/context7-mcp'],
    },
  },
  {
    id: 'obsidian-mcp',
    name: 'Obsidian MCP',
    description: 'Zarządzanie notatkami i bazą wiedzy w Obsidianie (wymaga pluginu Local REST API w Obsidianie).',
    kind: 'mcp_stdio',
    enabled: false,
    requireApproval: false,
    secretKeys: ['OBSIDIAN_API_KEY'],
    config: {
      command: 'uvx',
      args: ['--python', '3.12', 'mcp-obsidian'],
      envKeys: ['OBSIDIAN_API_KEY', 'OBSIDIAN_HOST', 'OBSIDIAN_PORT'],
      envDefaults: {
        OBSIDIAN_HOST: '127.0.0.1',
        OBSIDIAN_PORT: '27124',
      },
    } as ConnectorConfig,
  },
  {
    id: 'telegram-bot-api',
    name: 'Telegram Bot API',
    description: 'Wysyłanie i odbieranie wiadomości, dokumentów oraz zdjęć przez Telegram Bot API.',
    kind: 'rest_api',
    enabled: false,
    requireApproval: true,
    secretKeys: ['TELEGRAM_BOT_TOKEN'],
    config: {
      baseUrl: 'https://api.telegram.org',
      envKeys: ['TELEGRAM_BOT_TOKEN'],
      openApiSpec: TELEGRAM_OPENAPI_SPEC,
    },
  },
  {
    id: 'youtube-transcript-mcp',
    name: 'YouTube Transcript MCP',
    description: 'Pobieranie transkrypcji filmów YouTube do researchu i notatek (bez klucza API).',
    kind: 'mcp_stdio',
    enabled: false,
    requireApproval: false,
    secretKeys: [],
    config: {
      command: 'uvx',
      args: ['--from', 'git+https://github.com/jkawamoto/mcp-youtube-transcript', 'mcp-youtube-transcript'],
    },
  },
  {
    id: 'playwright-mcp',
    name: 'Playwright MCP',
    description: 'Automatyzacja i testowanie stron WWW w przeglądarce Playwright (bez klucza API).',
    kind: 'mcp_stdio',
    enabled: false,
    requireApproval: true,
    secretKeys: [],
    config: {
      command: 'npx',
      args: ['-y', '@playwright/mcp@latest'],
    },
  },
];
