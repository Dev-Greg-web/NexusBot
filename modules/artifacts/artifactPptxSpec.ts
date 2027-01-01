import type { ArtifactSpec, ArtifactLayoutChoice } from './artifactThemes.ts';
import type { PresentationThemeId } from '../presentations/presentationTypes.ts';

const VALID_PPT_THEMES = new Set<PresentationThemeId>([
  'executive_navy',
  'editorial_warm',
  'tech_slate',
  'emerald_modern',
  'crimson_bold',
]);

function readSectionHeading(sec: Record<string, unknown> | undefined): string {
  if (!sec) return '';
  const raw = sec.heading ?? sec.title ?? (sec.type === 'heading' ? sec.text : undefined);
  return typeof raw === 'string' ? raw.trim() : '';
}

function readSectionBullets(sec: Record<string, unknown> | undefined): string[] {
  if (!sec) return [];
  if (Array.isArray(sec.bullets)) {
    return sec.bullets.filter((b): b is string => typeof b === 'string' && b.trim().length > 0);
  }
  if (Array.isArray(sec.items)) {
    return sec.items.filter((b): b is string => typeof b === 'string' && b.trim().length > 0);
  }
  if (sec.type !== 'heading') {
    const body = sec.body ?? sec.content ?? sec.text;
    if (typeof body === 'string' && body.trim()) {
      return [body.trim().slice(0, 260)];
    }
  }
  return [];
}

function groupSectionsForSlides(sections: Array<Record<string, unknown>>): Array<{ heading: string; bullets: string[] }> {
  const grouped: Array<{ heading: string; bullets: string[] }> = [];
  for (const sec of sections) {
    if (!sec || typeof sec !== 'object') continue;
    const h = readSectionHeading(sec);
    const b = readSectionBullets(sec);
    if (sec.type === 'heading' && h) {
      grouped.push({ heading: h, bullets: [] });
    } else if (grouped.length > 0 && !h && b.length > 0) {
      grouped[grouped.length - 1].bullets.push(...b);
    } else if (h || b.length > 0) {
      grouped.push({ heading: h, bullets: b });
    }
  }
  return grouped;
}

function deriveCardTitle(bullet: string, fallbackHeading: string): { title: string; body: string } {
  const clean = bullet.trim();
  const sepMatch = clean.match(/^([^:—–-]{3,42})\s*[:—–-]\s+(.+)$/);
  if (sepMatch) {
    return { title: sepMatch[1].trim(), body: sepMatch[2].trim() };
  }
  const words = clean.split(/\s+/);
  if (words.length <= 5) {
    return { title: clean.slice(0, 48) || fallbackHeading, body: clean };
  }
  return { title: words.slice(0, 4).join(' ').replace(/[,;:.]+$/, ''), body: clean };
}

export function buildArtifactPptxArgs(params: {
  outputPath: string;
  spec: ArtifactSpec;
  layout: ArtifactLayoutChoice;
  title: string;
  includeSources: boolean;
  includeFooter: boolean;
  footerText: string;
}) {
  const { outputPath, spec, layout, title, includeSources, includeFooter, footerText } = params;
  const slideCount = Math.max(3, Math.min(30, spec.targetPages ?? 6));
  const pptTheme: PresentationThemeId = VALID_PPT_THEMES.has(layout.themeId as PresentationThemeId)
    ? (layout.themeId as PresentationThemeId)
    : 'executive_navy';
  const sections = spec.sections ?? [];
  const groupedSections = groupSectionsForSlides(sections);
  const subtitle = spec.subtitle ?? spec.topic;
  const footerLabel = includeFooter && footerText ? footerText.slice(0, 80) : undefined;

  const slides = Array.from({ length: slideCount }, (_, i) => {
    const isHero = i === 0;
    const isLast = i === slideCount - 1;
    const grouped = groupedSections[i - 1];
    const heading = grouped?.heading ?? '';
    const bullets = grouped?.bullets ?? [];

    if (isHero) {
      return {
        layout: 'hero' as const,
        title,
        subtitle,
        ...(footerLabel ? { footerLabel } : {}),
      };
    }
    if (isLast) {
      return {
        layout: 'conclusion' as const,
        title: heading || 'Podsumowanie i następne kroki',
        bullets: bullets.length > 0 ? bullets.slice(0, 5) : ['Kluczowe wnioski operacyjne', 'Rekomendowane działania'],
        ...(footerLabel ? { footerLabel } : {}),
      };
    }
    const sectionLabel = heading || `${title} — Część ${i + 1}`;
    const fallbackItems = [
      `Zakres i założenia dla: ${sectionLabel}`,
      `Konkretne wnioski operacyjne dotyczące: ${spec.topic || title}`,
    ];
    const cardItems = bullets.length > 0 ? bullets.slice(0, 4) : fallbackItems;
    return {
      layout: 'cards' as const,
      title: sectionLabel,
      cards: cardItems.map((b) => deriveCardTitle(b, sectionLabel)),
      ...(footerLabel ? { footerLabel } : {}),
    };
  });

  const normalizedSources = includeSources
    ? (spec.sources ?? [])
        .map((s) => ({
          ...(s.id ? { id: s.id } : {}),
          title: s.title,
          url: s.url && /^https?:\/\//i.test(s.url) ? s.url : 'https://example.com',
        }))
        .filter((s) => Boolean(s.title))
    : [];

  return {
    outputPath,
    applyEffects: false,
    spec: {
      title,
      subtitle,
      theme: pptTheme,
      sourcesMode: includeSources && normalizedSources.length > 0 ? 'with_sources' as const : 'without_sources' as const,
      sources: normalizedSources,
      plan: {
        topic: spec.topic || title,
        audience: 'General',
        coreThesis: spec.subtitle || spec.topic || title,
        language: spec.language || 'pl',
        slideOutline: slides.map((s, idx) => ({
          slideNumber: idx + 1,
          layout: s.layout,
          purpose: idx === 0 ? 'Wprowadzenie' : idx === slides.length - 1 ? 'Podsumowanie' : 'Omówienie zagadnienia',
          keyMessage: s.title,
        })),
      },
      slides,
    },
  };
}
