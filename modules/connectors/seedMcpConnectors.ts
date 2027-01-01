import { resolvePythonBin } from '../../shared/utils/pythonBin.ts';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { ConnectorRepository } from './connectorRepo.ts';
import type { DiscoveredConnectorTool } from './connectorTypes.ts';
import { CATALOG_CONNECTOR_SEEDS } from './connectorCatalogSeeds.ts';

export const GOOGLE_FLOW_FALLBACK_TOOLS: DiscoveredConnectorTool[] = [
  {
    name: 'flow_check_session',
    description: 'Sprawdza aktywną sesję Google Flow Studio.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'flow_credits',
    description: 'Pobiera aktualne saldo kredytów Google Flow.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'flow_guard_status',
    description: 'Sprawdza stan blokady bezpieczeństwa Google Flow.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'flow_generate_image',
    description: 'Generuje darmowy obraz Nano Banana ($0) w Google Flow.',
    inputSchema: {
      type: 'object',
      required: ['prompt', 'out_path'],
      properties: {
        prompt: { type: 'string', description: 'Opis obrazu (EN zalecany)' },
        out_path: { type: 'string', description: 'Ścieżka pliku wyjściowego PNG' },
        model: { type: 'string', enum: ['Nano Banana 3', 'Nano Banana 2.1', 'Nano Banana 2 Lite'], default: 'Nano Banana 3' },
        aspect: { type: 'string', enum: ['9:16', '16:9', '1:1', '4:3', '3:4'], default: '16:9' },
        resolution: { type: 'string', enum: ['1K', '2K'], default: '1K' },
        images: { type: 'array', description: 'Opcjonalne obrazy referencyjne' },
        workdir: { type: 'string', description: 'Opcjonalny katalog roboczy' },
      },
    },
  },
  {
    name: 'flow_generate_images_batch',
    description: 'Generuje wsadowo obrazy w Google Flow równolegle (1..4).',
    inputSchema: {
      type: 'object',
      required: ['jobs'],
      properties: {
        parallel: { type: 'number', default: 2, description: 'Liczba równoległych zadań (1..4)' },
        workdir: { type: 'string', description: 'Katalog roboczy' },
        jobs: { type: 'array', description: 'Lista zadań generowania' },
      },
    },
  },
  {
    name: 'flow_generate_video',
    description: 'Generuje wideo Omni Flash / Veo 3.1 w Google Flow (płatne kredyty).',
    inputSchema: {
      type: 'object',
      required: ['prompt', 'out_path'],
      properties: {
        prompt: { type: 'string', description: 'Opis ruchu i sceny wideo' },
        out_path: { type: 'string', description: 'Ścieżka pliku wyjściowego MP4' },
        start_image: { type: 'string', description: 'Klatka początkowa (obraz)' },
        end_image: { type: 'string', description: 'Klatka końcowa (obraz)' },
        ingredients: { type: 'array', description: 'Składniki/referencje' },
        duration: { type: 'number', enum: [4, 6, 8, 10], default: 8 },
        aspect: { type: 'string', enum: ['9:16', '16:9', '1:1'], default: '16:9' },
        recover: { type: 'boolean', default: false, description: 'Odzyskaj z .task za darmo' },
        workdir: { type: 'string', description: 'Katalog roboczy' },
      },
    },
  },
];

export const GOOGLE_NOTEBOOK_OFFICIAL_TOOLS: DiscoveredConnectorTool[] = [
  { name: 'create_notebook', description: 'Tworzy nowy notatnik (Official NotebookLM API).', inputSchema: { type: 'object', required: ['title'], properties: { title: { type: 'string' } } } },
  { name: 'get_notebook', description: 'Pobiera szczegóły notatnika.', inputSchema: { type: 'object', required: ['notebook_id'], properties: { notebook_id: { type: 'string' } } } },
  { name: 'list_notebooks', description: 'Listuje notatniki w projekcie GCP.', inputSchema: { type: 'object', properties: { page_size: { type: 'number' } } } },
  { name: 'update_notebook', description: 'Aktualizuje tytuł lub metadane notatnika.', inputSchema: { type: 'object', required: ['notebook_id'], properties: { notebook_id: { type: 'string' }, title: { type: 'string' } } } },
  { name: 'create_source', description: 'Dodaje źródło tekstowe lub URL do notatnika.', inputSchema: { type: 'object', required: ['notebook_id', 'source'], properties: { notebook_id: { type: 'string' }, source: { type: 'string' }, title: { type: 'string' } } } },
  { name: 'upload_source', description: 'Przesyła plik źródłowy do notatnika.', inputSchema: { type: 'object', required: ['notebook_id', 'file_path'], properties: { notebook_id: { type: 'string' }, file_path: { type: 'string' } } } },
  { name: 'get_source', description: 'Pobiera szczegóły źródła.', inputSchema: { type: 'object', required: ['notebook_id', 'source_id'], properties: { notebook_id: { type: 'string' }, source_id: { type: 'string' } } } },
  { name: 'list_sources', description: 'Listuje źródła w notatniku.', inputSchema: { type: 'object', required: ['notebook_id'], properties: { notebook_id: { type: 'string' } } } },
];

export const GEMINI_NOTEBOOK_CLI_FALLBACK_TOOLS: Array<DiscoveredConnectorTool & { subcategory: string }> = [
  // Notebooks
  { name: 'notebook_list', subcategory: 'Notebooks', description: 'Listuje wszystkie notatniki.', inputSchema: { type: 'object', properties: {} } },
  { name: 'notebook_create', subcategory: 'Notebooks', description: 'Tworzy nowy notatnik.', inputSchema: { type: 'object', required: ['title'], properties: { title: { type: 'string' } } } },
  { name: 'notebook_get', subcategory: 'Notebooks', description: 'Pobiera notatnik po ID.', inputSchema: { type: 'object', required: ['notebook_id'], properties: { notebook_id: { type: 'string' } } } },
  { name: 'notebook_rename', subcategory: 'Notebooks', description: 'Zmienia nazwę notatnika.', inputSchema: { type: 'object', required: ['notebook_id', 'title'], properties: { notebook_id: { type: 'string' }, title: { type: 'string' } } } },
  { name: 'notebook_delete', subcategory: 'Notebooks', description: 'Usuwa notatnik.', inputSchema: { type: 'object', required: ['notebook_id'], properties: { notebook_id: { type: 'string' }, confirm: { type: 'boolean' } } } },
  { name: 'notebook_describe', subcategory: 'Notebooks', description: 'Generuje opis notatnika.', inputSchema: { type: 'object', required: ['notebook_id'], properties: { notebook_id: { type: 'string' } } } },
  // Sources
  { name: 'source_add', subcategory: 'Sources', description: 'Dodaje źródło (URL/tekst/plik).', inputSchema: { type: 'object', required: ['notebook_id', 'source'], properties: { notebook_id: { type: 'string' }, source: { type: 'string' }, source_type: { type: 'string', enum: ['url', 'text', 'file', 'youtube'] } } } },
  { name: 'source_list', subcategory: 'Sources', description: 'Listuje źródła w notatniku.', inputSchema: { type: 'object', required: ['notebook_id'], properties: { notebook_id: { type: 'string' } } } },
  { name: 'source_get_content', subcategory: 'Sources', description: 'Pobiera treść źródła.', inputSchema: { type: 'object', required: ['notebook_id', 'source_id'], properties: { notebook_id: { type: 'string' }, source_id: { type: 'string' } } } },
  { name: 'source_describe', subcategory: 'Sources', description: 'Generuje podsumowanie źródła.', inputSchema: { type: 'object', required: ['notebook_id', 'source_id'], properties: { notebook_id: { type: 'string' }, source_id: { type: 'string' } } } },
  { name: 'source_delete', subcategory: 'Sources', description: 'Usuwa źródło.', inputSchema: { type: 'object', required: ['notebook_id', 'source_id'], properties: { notebook_id: { type: 'string' }, source_id: { type: 'string' } } } },
  { name: 'source_sync_drive', subcategory: 'Sources', description: 'Synchronizuje źródła Google Drive.', inputSchema: { type: 'object', required: ['notebook_id'], properties: { notebook_id: { type: 'string' } } } },
  // Query & Research
  { name: 'notebook_query', subcategory: 'Query & Research', description: 'Zadaje pytanie do notatnika.', inputSchema: { type: 'object', required: ['notebook_id', 'query'], properties: { notebook_id: { type: 'string' }, query: { type: 'string' }, source_ids: { type: 'array' } } } },
  { name: 'cross_notebook_query', subcategory: 'Query & Research', description: 'Odpytuje wiele notatników naraz.', inputSchema: 'object' as never },
  { name: 'research_start', subcategory: 'Query & Research', description: 'Rozpoczyna głęboki research.', inputSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string' }, mode: { type: 'string', enum: ['fast', 'deep'] } } } },
  { name: 'research_status', subcategory: 'Query & Research', description: 'Sprawdza status researchu.', inputSchema: { type: 'object', required: ['task_id'], properties: { task_id: { type: 'string' } } } },
  { name: 'research_import', subcategory: 'Query & Research', description: 'Importuje wyniki researchu do notatnika.', inputSchema: { type: 'object', required: ['notebook_id', 'task_id'], properties: { notebook_id: { type: 'string' }, task_id: { type: 'string' } } } },
  { name: 'chat_configure', subcategory: 'Query & Research', description: 'Konfiguruje zachowanie czatu notatnika.', inputSchema: { type: 'object', required: ['notebook_id'], properties: { notebook_id: { type: 'string' }, goal: { type: 'string' }, length: { type: 'string', enum: ['default', 'shorter', 'longer'] } } } },
  // Studio & Artifacts
  { name: 'studio_create', subcategory: 'Studio & Artifacts', description: 'Tworzy artefakt Studio (audio/video/report/quiz/flashcards/mind_map/slides/infographic/data_table).', inputSchema: { type: 'object', required: ['notebook_id', 'artifact_type'], properties: { notebook_id: { type: 'string' }, artifact_type: { type: 'string', enum: ['audio', 'video', 'report', 'quiz', 'flashcards', 'mind_map', 'slides', 'infographic', 'data_table'] }, focus_prompt: { type: 'string' } } } },
  { name: 'studio_status', subcategory: 'Studio & Artifacts', description: 'Sprawdza status artefaktów Studio.', inputSchema: { type: 'object', required: ['notebook_id'], properties: { notebook_id: { type: 'string' } } } },
  { name: 'studio_revise', subcategory: 'Studio & Artifacts', description: 'Poprawia wygenerowany artefakt Studio.', inputSchema: { type: 'object', required: ['notebook_id', 'artifact_id', 'instruction'], properties: { notebook_id: { type: 'string' }, artifact_id: { type: 'string' }, instruction: { type: 'string' } } } },
  { name: 'studio_delete', subcategory: 'Studio & Artifacts', description: 'Usuwa artefakt Studio.', inputSchema: { type: 'object', required: ['notebook_id', 'artifact_id'], properties: { notebook_id: { type: 'string' }, artifact_id: { type: 'string' } } } },
  { name: 'download_artifact', subcategory: 'Studio & Artifacts', description: 'Pobiera artefakt na dysk.', inputSchema: { type: 'object', required: ['notebook_id', 'artifact_id', 'out_path'], properties: { notebook_id: { type: 'string' }, artifact_id: { type: 'string' }, out_path: { type: 'string' } } } },
  // Automation & Sharing
  { name: 'batch', subcategory: 'Automation & Sharing', description: 'Wykonuje operacje wsadowe.', inputSchema: { type: 'object', required: ['operations'], properties: { operations: { type: 'array' } } } },
  { name: 'pipeline', subcategory: 'Automation & Sharing', description: 'Uruchamia pipeline NotebookLM.', inputSchema: { type: 'object', required: ['steps'], properties: { steps: { type: 'array' } } } },
  { name: 'tag', subcategory: 'Automation & Sharing', description: 'Zarządza tagami notatników.', inputSchema: { type: 'object', required: ['notebook_id', 'tags'], properties: { notebook_id: { type: 'string' }, tags: { type: 'array' } } } },
  { name: 'notebook_share_status', subcategory: 'Automation & Sharing', description: 'Sprawdza status udostępniania.', inputSchema: { type: 'object', required: ['notebook_id'], properties: { notebook_id: { type: 'string' } } } },
  { name: 'notebook_share_public', subcategory: 'Automation & Sharing', description: 'Przełącza publiczny link notatnika.', inputSchema: { type: 'object', required: ['notebook_id', 'enabled'], properties: { notebook_id: { type: 'string' }, enabled: { type: 'boolean' } } } },
  { name: 'notebook_share_invite', subcategory: 'Automation & Sharing', description: 'Zaprasza współautora po email.', inputSchema: { type: 'object', required: ['notebook_id', 'email'], properties: { notebook_id: { type: 'string' }, email: { type: 'string' }, role: { type: 'string', enum: ['viewer', 'editor'] } } } },
  { name: 'auth_status', subcategory: 'Automation & Sharing', description: 'Sprawdza status autoryzacji cookies (nlm login).', inputSchema: { type: 'object', properties: {} } },
].map((t) =>
  typeof t.inputSchema === 'string'
    ? { ...t, inputSchema: { type: 'object', required: ['notebook_ids', 'query'], properties: { notebook_ids: { type: 'array' }, query: { type: 'string' } } } }
    : t,
);

export function ensureMcpConnectors(db: DatabaseSync): void {
  const repo = new ConnectorRepository(db);

  if (!repo.getById('google-flow')) {
    const flowScriptPath = path.resolve(process.cwd(), 'google-flow-kit', 'tools', 'mcp_server.py');
    repo.create({
      id: 'google-flow',
      name: 'Google Flow Studio',
      description: 'Generowanie darmowych grafik Nano Banana ($0) oraz wideo Omni Flash / Veo 3.1 przez lokalną sesję Flow.',
      kind: 'mcp_stdio',
      enabled: true,
      requireApproval: false,
      config: {
        command: resolvePythonBin(),
        args: [flowScriptPath],
      },
      allowedAgents: [],
    });
  }

  if (!repo.getById('google-notebook-official')) {
    repo.create({
      id: 'google-notebook-official',
      name: 'Google Official NotebookLM MCP',
      description: 'Oficjalny serwer MCP Google (https://notebook.googleapis.com/mcp) wymagający tokenu OAuth i nagłówka x-goog-user-project.',
      kind: 'mcp_http',
      enabled: false,
      requireApproval: false,
      config: {
        url: 'https://notebook.googleapis.com/mcp',
        headerNames: ['x-goog-user-project'],
      },
      allowedAgents: [],
    });
  }

  if (!repo.getById('gemini-notebook-mcp')) {
    repo.create({
      id: 'gemini-notebook-mcp',
      name: 'NotebookLM MCP CLI (Isolated)',
      description: 'Pełny zestaw narzędzi jacob-bd/gemini-notebook-mcp-cli uruchamiany w izolowanym środowisku stdio.',
      kind: 'mcp_stdio',
      enabled: false,
      requireApproval: true,
      config: {
        command: 'notebooklm-mcp',
        args: [],
      },
      allowedAgents: [],
    });
  }

  for (const seed of CATALOG_CONNECTOR_SEEDS) {
    const existing = repo.getById(seed.id);
    if (!existing) {
      repo.create({
        id: seed.id,
        name: seed.name,
        description: seed.description,
        kind: seed.kind,
        enabled: seed.enabled,
        requireApproval: seed.requireApproval,
        secretKeys: seed.secretKeys,
        config: seed.config,
        allowedAgents: [],
      });
      continue;
    }
    // Auto-migrate broken legacy `npx -y mcp-obsidian` seed to `uvx --python 3.12 mcp-obsidian`
    // without touching saved user secrets.
    if (
      seed.id === 'obsidian-mcp' &&
      existing.config?.command === 'npx' &&
      Array.isArray(existing.config?.args) &&
      existing.config.args.some((a) => String(a).includes('mcp-obsidian'))
    ) {
      repo.update('obsidian-mcp', {
        config: {
          ...existing.config,
          command: 'uvx',
          args: ['--python', '3.12', 'mcp-obsidian'],
          envKeys: Array.from(new Set([...(existing.config.envKeys ?? []), 'OBSIDIAN_API_KEY', 'OBSIDIAN_HOST', 'OBSIDIAN_PORT'])),
          envDefaults: {
            OBSIDIAN_HOST: '127.0.0.1',
            OBSIDIAN_PORT: '27124',
            ...((existing.config as { envDefaults?: Record<string, string> }).envDefaults ?? {}),
          },
        } as typeof existing.config,
      });
    }
  }
}
