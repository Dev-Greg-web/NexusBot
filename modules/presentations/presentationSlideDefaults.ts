import type { PresentationSlideSpec, PresentationSpec } from './presentationTypes.ts';

export function ensurePresentationTitle(
  sanitized: PresentationSpec,
  warnings: string[],
  errors: string[],
): void {
  if (sanitized.title && sanitized.title.trim()) return;
  const fallbackTitle =
    sanitized.plan?.topic?.trim() ||
    (Array.isArray(sanitized.slides) ? sanitized.slides[0]?.title?.trim() : '');
  if (fallbackTitle) {
    sanitized.title = fallbackTitle;
    warnings.push('Synthesized missing presentation "title" from plan.topic / first slide title.');
  } else {
    errors.push('Presentation "title" is required.');
  }
}

export function ensureImageTextDefaults(
  slide: PresentationSlideSpec,
  num: number,
  usable: (v: unknown) => v is string,
  warnings: string[],
): void {
  if (!usable(slide.rightTitle)) {
    const derived = [slide.kicker, slide.subtitle, slide.title].find(usable);
    if (derived) {
      slide.rightTitle = derived.trim();
      warnings.push(`Slide ${num}: synthesized image_text rightTitle from slide metadata.`);
    }
  }
  if (!(slide.bullets?.length || slide.rightBullets?.length)) {
    const derivedBullets = [slide.subtitle, slide.content, slide.imageCaption]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim());
    if (derivedBullets.length > 0) {
      slide.bullets = derivedBullets;
      warnings.push(`Slide ${num}: synthesized image_text bullets from subtitle/content/imageCaption.`);
    }
  }
}
