import { describe, expect, it } from 'vitest';
import { detectArtifactIntent } from '../../modules/artifacts/artifactIntent.ts';
import { getStatusBadgeMeta } from '../../apps/frontend/src/utils/statusBadges.ts';

describe('Artifact auto-modal intent & awaiting_user status', () => {
  it('sets configRequired=true with cleaned topic and format when user asks for PDF without options', () => {
    const res = detectArtifactIntent('Zrób mi PDF o energii słonecznej');
    expect(res.isArtifactRequest).toBe(true);
    expect(res.format).toBe('pdf');
    expect(res.configRequired).toBe(true);
    expect(res.skipQuestions).toBe(false);
    expect(res.topic.toLowerCase()).toContain('energii słonecznej');
  });

  it('extracts optional language, targetPages, and includeSources hints for pre-filling modal', () => {
    const res = detectArtifactIntent('Przygotuj raport docx na temat AI 6 stron po angielsku bez źródeł');
    expect(res.isArtifactRequest).toBe(true);
    expect(res.format).toBe('docx');
    expect(res.targetPages).toBe(6);
    expect(res.language).toBe('English');
    expect(res.includeSources).toBe(false);
  });

  it('skips modal (configRequired=false) when user writes szybko / domyślnie / bez pytań', () => {
    for (const prompt of [
      'Zrób mi PDF o energii słonecznej bez pytań',
      'Wygeneruj docx o rynku SaaS domyślnie',
      'Stwórz szybko xlsx z budżetem',
    ]) {
      const res = detectArtifactIntent(prompt);
      expect(res.isArtifactRequest).toBe(true);
      expect(res.skipQuestions).toBe(true);
      expect(res.configRequired).toBe(false);
    }
  });

  it('maps awaiting_user / awaiting_human_auth / waiting to amber "Oczekuje na odpowiedź" badge', () => {
    for (const status of ['awaiting_user', 'awaiting_human_auth', 'waiting', 'needs_approval']) {
      const meta = getStatusBadgeMeta(status);
      expect(meta.label).toBe('Oczekuje na odpowiedź');
      expect(meta.tone).toBe('amber');
      expect(meta.className).toContain('amber');
    }
    expect(getStatusBadgeMeta('running').label).toBe('Pracuje');
    expect(getStatusBadgeMeta('completed').label).toBe('Gotowe');
    expect(getStatusBadgeMeta('cancelled').label).toBe('Anulowano');
    expect(getStatusBadgeMeta('failed').label).toBe('Błąd');
  });
});
