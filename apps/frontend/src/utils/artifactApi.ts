import { apiFetch } from './apiClient';

export type ArtifactFormat = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'html' | 'md';
export type XlsxScope = 'compact' | 'standard' | 'full';
export type ArtifactStep = 'ai_writing' | 'charts' | 'rendering' | 'verifying' | 'done';
export type WatermarkPosition =
  | 'diagonal_center'
  | 'horizontal_center'
  | 'top_header'
  | 'bottom_footer'
  | 'side_left'
  | 'side_right'
  | 'corner_tl'
  | 'corner_tr'
  | 'corner_bl'
  | 'corner_br';
export type WatermarkSizePreset = 'small' | 'medium' | 'large';

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  position: WatermarkPosition;
  sizePreset: WatermarkSizePreset;
  scale: number;
  opacity: number;
  rotation: number;
  replaceFooter: boolean;
}

export interface ArtifactThemeSummary {
  id: string;
  name: string;
  primary: string;
  secondary: string;
  accent: string;
  highlight: string;
}

export interface ArtifactGenerateRequest {
  topic: string;
  format: ArtifactFormat;
  theme: string;
  provider?: string;
  modelId?: string;
  targetPages?: number;
  xlsxScope?: XlsxScope;
  language: string;
  includeSources: boolean;
  includeFooter: boolean;
  footerText?: string;
  watermark?: WatermarkConfig;
  stream?: boolean;
}

export interface ArtifactGenerateResponse {
  ok: boolean;
  format: ArtifactFormat;
  path?: string;
  bytes?: number;
  pageCount?: number;
  chars?: number;
  mediaAssetId?: string;
  themeId?: string;
  heroVariant?: string;
  aiModel?: string;
  sourcesCount?: number;
  error?: string;
}

export const ARTIFACT_STEP_LABELS: Record<ArtifactStep, string> = {
  ai_writing: 'Piszę treść z AI…',
  charts: 'Tworzę wykresy…',
  rendering: 'Składam PDF…',
  verifying: 'Sprawdzam plik…',
  done: 'Gotowe',
};

export const FALLBACK_THEMES: ArtifactThemeSummary[] = [
  { id: 'midnight_cobalt', name: 'Midnight Cobalt', primary: '#0B1120', secondary: '#1E3A8A', accent: '#2563EB', highlight: '#10B981' },
  { id: 'forest_gold', name: 'Forest Gold', primary: '#0C1F1A', secondary: '#065F46', accent: '#059669', highlight: '#D97706' },
  { id: 'burgundy_slate', name: 'Burgundy Slate', primary: '#1E1016', secondary: '#881337', accent: '#BE123C', highlight: '#F59E0B' },
  { id: 'indigo_coral', name: 'Indigo Coral', primary: '#13112B', secondary: '#3730A3', accent: '#4F46E5', highlight: '#F97316' },
  { id: 'ocean_amber', name: 'Ocean Amber', primary: '#0A1929', secondary: '#0369A1', accent: '#0284C7', highlight: '#F59E0B' },
  { id: 'graphite_lime', name: 'Graphite Lime', primary: '#111827', secondary: '#1F2937', accent: '#16A34A', highlight: '#0EA5E9' },
  { id: 'editorial_ink', name: 'Editorial Ink', primary: '#161616', secondary: '#1B2A4A', accent: '#1B2A4A', highlight: '#8C6A3D' },
  { id: 'nordic_ice', name: 'Nordic Ice', primary: '#0F172A', secondary: '#155E75', accent: '#0891B2', highlight: '#6366F1' },
  { id: 'terracotta_sand', name: 'Terracotta Sand', primary: '#1F1713', secondary: '#9A3412', accent: '#C2410C', highlight: '#0D9488' },
  { id: 'royal_violet', name: 'Royal Violet', primary: '#140F2D', secondary: '#5B21B6', accent: '#7C3AED', highlight: '#EC4899' },
];

export async function fetchArtifactThemesApi(): Promise<ArtifactThemeSummary[]> {
  try {
    const res = await apiFetch('/api/artifacts/themes', { method: 'GET' });
    if (!res.ok) return FALLBACK_THEMES;
    const data = (await res.json()) as { themes?: ArtifactThemeSummary[] };
    return Array.isArray(data.themes) && data.themes.length > 0 ? data.themes : FALLBACK_THEMES;
  } catch {
    return FALLBACK_THEMES;
  }
}

export async function generateArtifactApi(payload: ArtifactGenerateRequest): Promise<ArtifactGenerateResponse> {
  const res = await apiFetch('/api/artifacts/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json()) as ArtifactGenerateResponse;
}

export async function generateArtifactStreamApi(
  payload: ArtifactGenerateRequest,
  onPhase: (phase: ArtifactStep, detail?: string) => void,
): Promise<ArtifactGenerateResponse> {
  const res = await apiFetch('/api/artifacts/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ ...payload, stream: true }),
  });

  const ct = res.headers.get('content-type') ?? '';
  if (!ct.includes('text/event-stream') || !res.body) {
    return (await res.json()) as ArtifactGenerateResponse;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let finalResult: ArtifactGenerateResponse | null = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const chunks = buf.split('\n\n');
    buf = chunks.pop() ?? '';
    for (const chunk of chunks) {
      const evLine = chunk.match(/^event:\s*(.+)$/m);
      const dataLine = chunk.match(/^data:\s*(.+)$/m);
      if (!evLine || !dataLine) continue;
      const evName = evLine[1].trim();
      try {
        const parsed = JSON.parse(dataLine[1]) as Record<string, unknown>;
        if (evName === 'phase' && typeof parsed.phase === 'string') {
          onPhase(parsed.phase as ArtifactStep, typeof parsed.detail === 'string' ? parsed.detail : undefined);
        } else if (evName === 'result') {
          finalResult = parsed as unknown as ArtifactGenerateResponse;
        }
      } catch {
        // ignore malformed chunk
      }
    }
  }
  return finalResult ?? { ok: false, format: payload.format, error: 'Brak odpowiedzi końcowej z generatora.' };
}
