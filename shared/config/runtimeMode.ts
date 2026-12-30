export type RuntimeMode = 'local' | 'cloud';

export interface RuntimeCapabilities {
  desktopControlEnabled: boolean;
  nativeFolderPickerEnabled: boolean;
  localVoiceBinariesEnabled: boolean;
  chromeCdpEnabled: boolean;
  localOllamaEnabled: boolean;
}

export interface RuntimeConfig {
  mode: RuntimeMode;
  isCloud: boolean;
  isLocal: boolean;
  host: string;
  port: number;
  databaseUrl: string | null;
  usePostgres: boolean;
  capabilities: RuntimeCapabilities;
  allowedOrigins: string[];
}

export interface UnavailableInCloudPayload {
  ok: false;
  status: 'unavailable_in_cloud';
  feature: string;
  error: string;
}

export function getRuntimeMode(env: NodeJS.ProcessEnv = process.env): RuntimeMode {
  const explicit = env.NEXUS_RUNTIME_MODE?.trim().toLowerCase();
  if (explicit === 'local') return 'local';
  if (explicit === 'cloud') return 'cloud';
  if (Boolean(env.RENDER)) return 'cloud';
  return 'local';
}

function normalizeOrigin(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function buildAllowedOrigins(env: NodeJS.ProcessEnv, isCloud: boolean, port: number): string[] {
  const origins = new Set<string>();
  const rawList = (env.NEXUS_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
  for (const o of rawList) origins.add(o);

  const frontendUrl = env.NEXUS_FRONTEND_URL ? normalizeOrigin(env.NEXUS_FRONTEND_URL) : '';
  if (frontendUrl) origins.add(frontendUrl);

  const renderUrl = env.RENDER_EXTERNAL_URL ? normalizeOrigin(env.RENDER_EXTERNAL_URL) : '';
  if (renderUrl) origins.add(renderUrl);

  if (!isCloud) {
    const defaultFe = frontendUrl || 'http://localhost:5173';
    origins.add(`http://127.0.0.1:${port}`);
    origins.add(`http://localhost:${port}`);
    origins.add(`http://[::1]:${port}`);
    origins.add(defaultFe);
    origins.add(defaultFe.replace('localhost', '127.0.0.1'));
    origins.add(defaultFe.replace('127.0.0.1', 'localhost'));
    origins.add('http://127.0.0.1:4173');
    origins.add('http://localhost:4173');
  }
  return Array.from(origins);
}

export function getRuntimeConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const mode = getRuntimeMode(env);
  const isCloud = mode === 'cloud';
  const rawPort = env.PORT || env.NEXUS_API_PORT || '8787';
  const parsedPort = Number(rawPort);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 8787;
  const host = isCloud ? '0.0.0.0' : '127.0.0.1';
  const databaseUrl = env.DATABASE_URL?.trim() || null;
  const dbDriver = env.NEXUS_DB_DRIVER?.trim().toLowerCase();
  const usePostgres = Boolean(databaseUrl) && (isCloud || dbDriver === 'postgres');

  const ollamaUrl = env.OLLAMA_BASE_URL?.trim() ?? '';
  const hasRemoteOllama = Boolean(ollamaUrl && !/127\.0\.0\.1|localhost/i.test(ollamaUrl));

  return {
    mode,
    isCloud,
    isLocal: !isCloud,
    host,
    port,
    databaseUrl,
    usePostgres,
    capabilities: {
      desktopControlEnabled: !isCloud,
      nativeFolderPickerEnabled: !isCloud,
      localVoiceBinariesEnabled: !isCloud,
      chromeCdpEnabled: !isCloud,
      localOllamaEnabled: !isCloud || hasRemoteOllama,
    },
    allowedOrigins: buildAllowedOrigins(env, isCloud, port),
  };
}

export function unavailableInCloudPayload(
  feature: string,
  message: string,
): UnavailableInCloudPayload {
  return {
    ok: false,
    status: 'unavailable_in_cloud',
    feature,
    error: message,
  };
}
