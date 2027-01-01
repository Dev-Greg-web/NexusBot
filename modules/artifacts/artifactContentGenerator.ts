import { buildArtifactModelChain } from './artifactModelChain.ts';
import { routeChatStream } from '../router/router.ts';
import { searchWeb, type WebSearchResult } from '../tools/webSearch.ts';
import type { ArtifactSpec } from './artifactThemes.ts';

export { buildArtifactModelChain };
const INTERACTIVE_HTML_RE = /kalkulator|calculator|symulator|simulator|interaktywn|interactive|konwerter|converter|quiz|planer|planner|budżet|dashboard|narzędzie|app|aplikacj/i;

export type ArtifactPhase = 'ai_writing' | 'charts' | 'rendering' | 'verifying' | 'done';

export interface ContentValidationResult {
  ok: boolean;
  chars: number;
  blockCount: number;
  minChars: number;
  error?: string;
}

export function countArtifactContentChars(spec: ArtifactSpec): { chars: number; blockCount: number } {
  let chars = 0;
  let blockCount = 0;
  const add = (val: unknown) => {
    const s = typeof val === 'string' ? val.trim() : '';
    if (s.length > 0) chars += s.length;
  };

  if (Array.isArray(spec.sections)) {
    for (const sec of spec.sections) {
      if (!sec || typeof sec !== 'object') continue;
      blockCount += 1;
      add(sec.text);
      add(sec.title);
      if (Array.isArray(sec.items)) sec.items.forEach((it) => add(typeof it === 'string' ? it : JSON.stringify(it)));
      if (Array.isArray(sec.rows)) sec.rows.forEach((r) => add(Array.isArray(r) ? r.join(' ') : String(r)));
      if (Array.isArray(sec.cards)) {
        sec.cards.forEach((c) => {
          if (c && typeof c === 'object') {
            add((c as Record<string, unknown>).title);
            add((c as Record<string, unknown>).description);
          }
        });
      }
    }
  }
  if (Array.isArray(spec.kpis)) {
    spec.kpis.forEach((k) => { blockCount += 1; add(k.label); add(k.value); add(k.delta); });
  }
  if (Array.isArray(spec.cards)) {
    spec.cards.forEach((c) => { blockCount += 1; add(c.title); add(c.description); add(c.gain); });
  }
  if (Array.isArray(spec.tables)) {
    spec.tables.forEach((t) => {
      blockCount += 1;
      add(t.name);
      t.headers?.forEach(add);
      t.rows?.forEach((r) => r.forEach((cell) => add(String(cell ?? ''))));
    });
  }
  if (Array.isArray(spec.charts)) {
    spec.charts.forEach((ch) => {
      if (ch && typeof ch === 'object') {
        blockCount += 1;
        add((ch as Record<string, unknown>).title);
        add((ch as Record<string, unknown>).subtitle);
      }
    });
  }
  if (Array.isArray(spec.roadmap)) {
    spec.roadmap.forEach((r) => { blockCount += 1; add(r.step); add(r.detail); });
  }
  if (typeof spec.interactiveHtml === 'string' && spec.interactiveHtml.trim()) {
    blockCount += 1;
    add(spec.interactiveHtml);
  }
  return { chars, blockCount };
}

export function validateArtifactSpecContent(spec: ArtifactSpec): ContentValidationResult {
  const { chars, blockCount } = countArtifactContentChars(spec);
  const pages = Math.max(1, Math.min(30, spec.targetPages ?? 1));
  const minChars = spec.format === 'xlsx' ? 60 : Math.max(140, Math.min(pages, 6) * 90);
  if (blockCount === 0 || chars < minChars) {
    return {
      ok: false,
      chars,
      blockCount,
      minChars,
      error: `Zbyt mało treści do zapisania pliku ${spec.format.toUpperCase()} (${chars} znaków, ${blockCount} bloków; minimum: ${minChars}). Przerwano generowanie, aby nie zapisać pustego dokumentu.`,
    };
  }
  return { ok: true, chars, blockCount, minChars };
}

export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function buildGenerationPrompt(spec: ArtifactSpec, webResults: WebSearchResult[]): { system: string; user: string } {
  const lang = spec.language?.trim() || 'Polski';
  const pages = Math.max(2, Math.min(16, spec.targetPages ?? 4));
  const fmt = spec.format.toUpperCase();
  const minSections = spec.format === 'xlsx' ? 4 : pages <= 2 ? 3 : Math.max(4, Math.min(20, pages * 2));

  const webBlock = webResults.length > 0
    ? `\n\nAKTUALNE WYNIKI Z INTERNETU (użyj do faktów i cytowania źródeł):\n${webResults
        .slice(0, 6)
        .map((r, i) => `[${i + 1}] ${r.title} — ${r.url}\n${r.snippet}${r.content ? `\nTreść: ${r.content.slice(0, 700)}` : ''}`)
        .join('\n\n')}`
    : '';

  const system = `Jesteś ekspertem redakcyjnym i analitycznym NEXUS. Twoim zadaniem jest stworzenie bogatego, merytorycznego dokumentu w formacie ${fmt} jako ŚCISŁY OBIEKT JSON (bez żadnego tekstu poza JSON).
Zasady:
- Pisz wyłącznie w języku: ${lang}.
- Zero placeholderów typu "Lorem ipsum", "Przykładowa treść", "Kluczowa teza".
- Każda sekcja ma być konkretna, szczegółowa i dostosowana do tematu.
- Zwróć dokładny JSON zgodny ze schematem:
{
  "title": "Tytuł główny",
  "subtitle": "Konkretny podtytuł (1-2 zdania)",
  "badge": "KRÓTKA ETYKIETA NP. RAPORT ANALITYCZNY",
  "kpis": [{ "label": "Nazwa", "value": "Wartość", "delta": "+12%" }],
  "sections": [
    { "type": "heading", "text": "Nazwa sekcji" },
    { "type": "paragraph", "text": "Bogaty akapit 3-5 zdań..." },
    { "type": "bullets", "items": ["Konkret 1...", "Konkret 2...", "Konkret 3..."] },
    { "type": "callout", "kind": "insight", "title": "Kluczowy wniosek:", "text": "Konkretna obserwacja..." },
    { "type": "table", "rows": [["Kolumna 1", "Kolumna 2", "Kolumna 3"], ["Wiersz 1", "Wartość", "Uwaga"]] }
  ],
  "cards": [{ "title": "Obszar", "description": "2-3 zdania szczegółów", "gain": "Efekt" }],
  "tables": [{ "name": "Dane", "headers": ["Kategoria", "Wartość"], "rows": [["A", 120], ["B", 240]], "columnFormats": ["", "number"], "summaryRow": ["Suma", "SUM"] }],
  "charts": [{ "type": "bar", "title": "Tytuł wykresu", "subtitle": "Jednostka", "labels": ["2023", "2024", "2025", "2026"], "values": [12, 18, 25, 34], "caption": "Opis trendu" }],
  "roadmap": [{ "step": "Etap 1", "detail": "Konkretny opis działania..." }],
  "sources": [{ "id": "1", "title": "Tytuł źródła", "url": "https://..." }]
}
Wymagania ilościowe dla ${pages} stron:
- Minimum ${minSections} elementów w "sections" (mieszaj heading, paragraph, bullets, callout, table).
- Dokładnie 4 elementy w "kpis".
- 4–6 elementów w "cards".
- 1–2 tabele z realnymi danymi w "tables"${fmt === 'XLSX' ? ' (wartości liczbowe jako number, nie string!)' : ''}.
- 1–2 wykresy z realnymi/szacunkowymi liczbami w "charts" (4–6 etykiet).
- 3–5 etapów w "roadmap".
- Jeśli brak twardych danych, wyraźnie oznacz liczby jako szacunki rynkowe.`;

  const interactiveHtmlHint = spec.format === 'html' && INTERACTIVE_HTML_RE.test(spec.topic)
    ? `\n\nWYMAGANIA INTERAKTYWNE (HTML):
- Temat wymaga REALNEJ aplikacji interaktywnej (nie statycznego raportu!).
- W zwróconym JSON dodaj pole "interactiveHtml": kompletny, samodzielny fragment HTML+CSS+JS zawierający realne kontrolki (<input>, <select>, <button>) oraz działające obliczenia JavaScript na żywo reagujące na input/click.
- ZERO statycznego tekstu bez interakcji — użytkownik musi móc zmieniać parametry i widzieć wynik na żywo.`
    : '';

  const user = `Temat dokumentu: "${spec.topic}"
Docelowa liczba ${spec.format === 'pptx' ? 'slajdów' : 'stron'}: ${pages}
Format: ${fmt}
Uwzględnij źródła: ${spec.includeSources !== false ? 'TAK' : 'NIE'}${interactiveHtmlHint}${webBlock}

Wygeneruj teraz kompletny, bogaty JSON.`;
  return { system, user };
}

export async function generateArtifactContentWithAi(
  baseSpec: ArtifactSpec,
  opts: {
    onPhase?: (phase: ArtifactPhase, detail?: string) => void;
    signal?: AbortSignal;
    disableWebSearch?: boolean;
    preferredProvider?: string;
    preferredModelId?: string;
  } = {},
): Promise<{ ok: true; spec: ArtifactSpec; modelId: string; sourcesCount: number } | { ok: false; error: string }> {
  let webResults: WebSearchResult[] = [];
  if (baseSpec.includeSources !== false && !opts.disableWebSearch) {
    opts.onPhase?.('ai_writing', 'Zbieram aktualne źródła i piszę treść z AI…');
    try {
      webResults = await searchWeb(baseSpec.topic);
    } catch {
      webResults = [];
    }
  } else {
    opts.onPhase?.('ai_writing', 'Piszę treść z AI…');
  }

  const { system, user } = buildGenerationPrompt(baseSpec, webResults);
  const { primary, fallbacks } = buildArtifactModelChain(opts.preferredProvider, opts.preferredModelId);
  let accumulated = '';
  let resolvedModel = primary.modelId;
  let routeError: string | null = null;

  await routeChatStream(
    {
      botId: 'artifact-generator',
      botName: 'NEXUS Artifact Generator',
      mode: 'auto_fallback',
      primary,
      fallbacks,
      freePoolIds: [],
      useOpenRouterFreeAuto: true,
      params: { temperature: 0.4, maxTokens: 8192 },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    },
    (ev) => {
      if (ev.type === 'delta') {
        accumulated = ev.replace ? ev.text : accumulated + ev.text;
      } else if (ev.type === 'meta') {
        resolvedModel = ev.modelId;
      } else if (ev.type === 'done' && ev.modelId) {
        resolvedModel = ev.modelId;
      } else if (ev.type === 'error') {
        routeError = ev.message;
      }
    },
    opts.signal,
  );

  if (routeError && !accumulated.trim()) {
    return { ok: false, error: `Model AI nie wygenerował treści: ${routeError}` };
  }

  const parsed = extractJsonObject(accumulated);
  if (!parsed) {
    return {
      ok: false,
      error: `Model AI (${resolvedModel}) zwrócił odpowiedź w nieprawidłowym formacie JSON. Spróbuj ponownie.`,
    };
  }

  opts.onPhase?.('charts', 'Tworzę wykresy i składam strukturę…');

  const fallbackSources = webResults.slice(0, 6).map((r, i) => ({
    id: String(i + 1),
    title: r.title,
    url: r.url,
  }));
  const rawSources = Array.isArray(parsed.sources) && parsed.sources.length > 0
    ? (parsed.sources as ArtifactSpec['sources'])
    : fallbackSources;

  const merged: ArtifactSpec = {
    ...baseSpec,
    title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : baseSpec.title || baseSpec.topic,
    subtitle: typeof parsed.subtitle === 'string' && parsed.subtitle.trim() ? parsed.subtitle.trim() : baseSpec.subtitle,
    badge: typeof parsed.badge === 'string' && parsed.badge.trim() ? parsed.badge.trim() : baseSpec.badge,
    kpis: Array.isArray(parsed.kpis) ? (parsed.kpis as ArtifactSpec['kpis']) : baseSpec.kpis,
    sections: Array.isArray(parsed.sections) ? (parsed.sections as ArtifactSpec['sections']) : baseSpec.sections,
    cards: Array.isArray(parsed.cards) ? (parsed.cards as ArtifactSpec['cards']) : baseSpec.cards,
    tables: Array.isArray(parsed.tables) ? (parsed.tables as ArtifactSpec['tables']) : baseSpec.tables,
    charts: Array.isArray(parsed.charts) ? (parsed.charts as ArtifactSpec['charts']) : baseSpec.charts,
    roadmap: Array.isArray(parsed.roadmap) ? (parsed.roadmap as ArtifactSpec['roadmap']) : baseSpec.roadmap,
    sources: baseSpec.includeSources === false ? [] : rawSources,
    interactiveHtml: typeof parsed.interactiveHtml === 'string' && parsed.interactiveHtml.trim()
      ? parsed.interactiveHtml.trim()
      : baseSpec.interactiveHtml,
  };

  const check = validateArtifactSpecContent(merged);
  if (!check.ok) {
    return { ok: false, error: check.error ?? 'Wygenerowana treść nie spełnia wymagań jakości.' };
  }

  return { ok: true, spec: merged, modelId: resolvedModel, sourcesCount: merged.sources?.length ?? 0 };
}
