import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createPresentationLoopState,
  handlePresentationToolResult,
} from '../../modules/presentations/presentationLoopGuard.ts';
import { executePresentationTool } from '../../modules/presentations/presentationService.ts';
import type { PresentationSpec } from '../../modules/presentations/presentationTypes.ts';

const tmpDir = path.join(os.tmpdir(), `nexus-overlap-reg-${Date.now()}`);
mkdirSync(tmpDir, { recursive: true });

afterAll(() => {
  try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

function buildDeterministicSpec(): PresentationSpec {
  return {
    title: 'Test regresji geometrii i nakładania tekstu',
    theme: 'executive_navy',
    plan: {
      topic: 'Walidacja geometrii wszystkich layoutów PPTX',
      coreThesis: 'Elementy tekstowe nie kolidują ze sobą niezależnie od długości etykiet i polskich znaków.',
      language: 'pl',
    },
    effects: { enabled: false, transition: 'none', entranceAnimations: 'none' },
    slides: [
      {
        layout: 'hero',
        kicker: 'TEST GEOMETRII',
        title: 'Weryfikacja układów prezentacji NEXUS',
        subtitle: 'Sprawdzenie kolizji tekstu, polskich znaków (ąęćłńóśźż) i długich etykiet.',
        highlights: ['Zero kolizji', '12+ layoutów', 'Polskie znaki'],
      },
      {
        layout: 'cards',
        kicker: 'UI ARCHITECTURE',
        title: 'Stany interfejsu agenta w układzie czterech kart',
        subtitle: 'Karty z etykietami badge i polskimi tytułami nie mogą się nakładać.',
        cards: [
          { badge: 'UI STATE', title: 'Kropka Animacyjna', body: 'Wyraźnie sygnalizuje aktywny stan pracy i oczekiwania.' },
          { badge: 'REASONING', title: 'Wskaźnik Rozumowania', body: 'Prezentuje postęp analizy krok po kroku.' },
          { badge: 'TOOLS', title: 'Integracja Tooli', body: 'Łączy wywołania narzędzi lokalnych z raportem wyniku.' },
          { badge: 'STREAM', title: 'Płynne Przejście', body: 'Zapewnia ciągłość strumieniowanej odpowiedzi bez skoków.' },
        ],
      },
      {
        layout: 'cards',
        kicker: 'RLHF PIPELINE',
        title: 'Cztery etapy treningu modelu z etykietami badge',
        subtitle: 'Długie tytuły z nawiasami i polskimi znakami w siatce 2x2.',
        cards: [
          { badge: 'ETAP 1', title: 'Trening Nadzorowany (SFT)', body: 'Dostrajanie modelu bazowego na wysokiej jakości przykładach.' },
          { badge: 'ETAP 2', title: 'Model Nagrody (Reward Model)', body: 'Ocena jakości odpowiedzi na podstawie preferencji użytkowników.' },
          { badge: 'ETAP 3', title: 'Optymalizacja PPO', body: 'Bezpieczna aktualizacja polityki odpowiedzi modelu.' },
          { badge: 'ETAP 4', title: 'Iteracyjna Poprawa', body: 'Kolejne cykle oceny jakości, korekty i weryfikacji.' },
        ],
      },
      {
        layout: 'timeline',
        kicker: 'HARMONOGRAM',
        title: 'Cztery etapy procesu trenowania modelu na osi czasu',
        subtitle: 'Sprawdzenie relacji etykiety fazy, koła i karty opisu.',
        steps: [
          { phase: 'ETAP 1', title: 'Trening Nadzorowany (SFT)', detail: 'Przygotowanie danych i pierwsze dostrojenie.' },
          { phase: 'ETAP 2', title: 'Model Nagrody (Reward Model)', detail: 'Trening klasyfikatora jakości odpowiedzi.' },
          { phase: 'ETAP 3', title: 'Optymalizacja PPO', detail: 'Dostrajanie polityki z ograniczeniem odchylenia.' },
          { phase: 'ETAP 4', title: 'Iteracyjna Poprawa', detail: 'Powtarzana ewaluacja i redukcja błędów.' },
        ],
      },
      {
        layout: 'cards',
        kicker: 'ONBOARDING',
        title: 'Kroki rejestracji użytkownika z długimi etykietami',
        subtitle: 'Test polskich znaków diakrytycznych w badge i nagłówku.',
        cards: [
          { badge: 'KROK 1', title: 'Rejestracja Konta', body: 'Założenie profilu z podstawowymi ustawieniami bezpieczeństwa.' },
          { badge: 'KROK 2', title: 'Weryfikacja Tożsamości', body: 'Potwierdzenie poprawności danych kontaktowych użytkownika.' },
          { badge: 'KROK 3', title: 'Konfiguracja Uprawnień', body: 'Dobór właściwego zakresu dostępu do modułów systemu.' },
          { badge: 'KROK 4', title: 'Pierwsze Uruchomienie', body: 'Przegląd najważniejszych funkcji i uruchomienie zadania.' },
        ],
      },
      {
        layout: 'cards',
        kicker: 'TRZY KOLUMNY',
        title: 'Test długich etykiet badge w układzie trzech kart',
        subtitle: 'Dynamiczna szerokość badge zapobiega zawijaniu i kolizjom.',
        cards: [
          { badge: 'WERYFIKACJA TOŻSAMOŚCI', title: 'Bezpieczeństwo dostępu', body: 'Ochrona danych bez utraty czytelności układu.' },
          { badge: 'ETAP WDROŻENIA', title: 'Spójność wizualna', body: 'Zachowanie hierarchii typograficznej i marginesów.' },
          { badge: 'KONTROLA JAKOŚCI', title: 'Niezależny audyt', body: 'Sprawdzenie współrzędnych każdego pola tekstowego.' },
        ],
      },
      {
        layout: 'process_diagram',
        kicker: 'PROCES',
        title: 'Bardzo długi tytuł diagramu procesu przekraczający sześćdziesiąt osiem znaków w nagłówku slajdu',
        subtitle: 'Weryfikacja odstępu linii pod tytułem i podtytułem.',
        steps: [
          { phase: 'KROK 1', title: 'Rejestracja Konta', detail: 'Utworzenie nowego konta.' },
          { phase: 'KROK 2', title: 'Weryfikacja Tożsamości', detail: 'Sprawdzenie poprawności danych.' },
          { phase: 'KROK 3', title: 'Konfiguracja', detail: 'Ustawienie parametrów.' },
          { phase: 'KROK 4', title: 'Walidacja', detail: 'Testy automatyczne.' },
          { phase: 'KROK 5', title: 'Publikacja', detail: 'Udostępnienie wyniku.' },
        ],
        takeaway: 'Linia dzieląca nagłówek nie przecina podtytułu przy długim tytule.',
      },
      {
        layout: 'comparison',
        kicker: 'PORÓWNANIE',
        title: 'Trzy kolumny z nagłówkami i podtytułami',
        subtitle: 'Weryfikacja braku nachodzenia tytułu i podtytułu kolumny.',
        columns: [
          { heading: 'Wariant A', subtitle: 'Podstawowy zakres', points: ['Prosta konfiguracja', 'Niski koszt utrzymania'] },
          { heading: 'Wariant B', subtitle: 'Rozszerzony zakres', points: ['Pełna walidacja geometrii', 'Lepsza czytelność'] },
          { heading: 'Wariant C', subtitle: 'Wariant docelowy', points: ['Zero kolizji tekstu', 'Polskie znaki zachowane'] },
        ],
      },
      {
        layout: 'split',
        kicker: 'ZAKRES',
        title: 'Różnice między układem i walidacją',
        leftTitle: 'Generator układu',
        leftBullets: ['Wyznacza rozłączne współrzędne', 'Dynamicznie dopasowuje etykiety'],
        rightTitle: 'Inspektor Content QA',
        rightBullets: ['Wykrywa rzeczywiste kolizje', 'Nie wyłącza reguły TEXT_OVERLAP'],
      },
      {
        layout: 'statistics',
        kicker: 'METRYKI',
        title: 'Kluczowe wskaźniki testu geometrii',
        stats: [
          { value: '12', delta: 'Layoutów', label: 'Pokrycie', detail: 'Wszystkie standardowe układy.' },
          { value: '0', delta: 'Błędów', label: 'Kolizje', detail: 'Brak przecięć ramek tekstu.' },
        ],
        takeaway: 'Wszystkie wartości wynikają bezpośrednio z kontrolowanego zestawu testowego.',
      },
      {
        layout: 'quote',
        title: 'Zasada niezawodnej prezentacji',
        quoteText: 'Poprawna geometria pól tekstowych gwarantuje czytelność bez ukrywania błędów walidacji.',
        quoteAuthor: 'Zespół jakości',
        quoteRole: 'Specyfikacja testowa',
      },
      {
        layout: 'conclusion',
        kicker: 'ZAKOŃCZENIE',
        title: 'Podsumowanie naprawy kolizji tekstu',
        subtitle: 'Weryfikacja geometrii, dekoracji i polskich znaków zakończona.',
        badges: ['QA PASS', 'PL OK'],
        cards: [
          { title: 'Karty 2x2', body: 'Etykiety badge są oddzielone od tytułów kart.' },
          { title: 'Nagłówki', body: 'Kicker, tytuł, podtytuł i linia podziału nie nachodzą na siebie.' },
          { title: 'Naprawa QA', body: 'Pętla Content QA pozwala na ograniczoną próbę poprawy.' },
        ],
        takeaway: 'Walidator TEXT_OVERLAP pozostaje aktywny z niezmienionym progiem.',
      },
    ],
  };
}

describe('presentation layout overlap root-cause regressions', () => {
  it('builds a deterministic multi-layout PPTX with zero text overlaps at strict tol=0.0', async () => {
    const outPath = path.join(tmpDir, 'overlap-regression.pptx');
    const result = await executePresentationTool(
      'presentation_create',
      { outputPath: outPath, applyEffects: false, spec: buildDeterministicSpec() },
      [tmpDir],
      { taskId: 'overlap-reg-task' },
    );

    expect(result.ok, result.error).toBe(true);
    expect(existsSync(outPath)).toBe(true);

    const inspectScript = `
import json, sys
from pptx import Presentation
prs = Presentation(sys.argv[1])
overlaps = []
diacritics_found = set()
decorative_count = 0
for si, sl in enumerate(prs.slides, 1):
    boxes = []
    for shp in sl.shapes:
        if shp.has_text_frame and shp.text_frame.text.strip():
            txt = shp.text_frame.text.strip()
            for ch in 'ąęćłńóśźżĄĘĆŁŃÓŚŹŻ':
                if ch in txt:
                    diacritics_found.add(ch)
            l, t, w, h = shp.left.inches, shp.top.inches, shp.width.inches, shp.height.inches
            boxes.append(((l, t, l + w, t + h), txt.replace('\\n', ' ')[:32]))
        else:
            decorative_count += 1
    for i in range(len(boxes)):
        for j in range(i + 1, len(boxes)):
            ra, ta = boxes[i]
            rb, tb = boxes[j]
            ix = min(ra[2], rb[2]) - max(ra[0], rb[0])
            iy = min(ra[3], rb[3]) - max(ra[1], rb[1])
            if ix > 0.0 and iy > 0.0:
                overlaps.append({'slide': si, 'a': ta, 'b': tb, 'ix': round(ix, 3), 'iy': round(iy, 3)})
print(json.dumps({'slides': len(prs.slides), 'overlaps': overlaps, 'decorative': decorative_count, 'diacritics': ''.join(sorted(diacritics_found))}, ensure_ascii=False))
`;
    const stdout = execFileSync('python', ['-c', inspectScript, outPath], {
      encoding: 'utf8',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    }).trim();
    const report = JSON.parse(stdout) as {
      slides: number;
      overlaps: Array<Record<string, unknown>>;
      decorative: number;
      diacritics: string;
    };

    expect(report.slides).toBe(12);
    expect(report.overlaps).toEqual([]);
    expect(report.decorative).toBeGreaterThan(20);
    expect(report.diacritics.length).toBeGreaterThan(5);
  }, 60_000);

  it('keeps TEXT_OVERLAP validator active and flags genuinely overlapping text boxes', async () => {
    const badPath = path.join(tmpDir, 'synthetic-overlap.pptx');
    const makeBad = `
import sys
from pptx import Presentation
from pptx.util import Inches
prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)
sl = prs.slides.add_slide(prs.slide_layouts[6])
tb1 = sl.shapes.add_textbox(Inches(1.0), Inches(1.0), Inches(3.0), Inches(0.8))
tb1.text_frame.text = 'Pierwszy tekst'
tb2 = sl.shapes.add_textbox(Inches(1.2), Inches(1.2), Inches(3.0), Inches(0.8))
tb2.text_frame.text = 'Drugi nachodzacy tekst'
prs.save(sys.argv[1])
`;
    execFileSync('python', ['-c', makeBad, badPath], { encoding: 'utf8' });

    const out = execFileSync(
      'python',
      [path.resolve(process.cwd(), 'scripts', 'presentation_engine.py'), 'inspect', '--file', badPath],
      { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } },
    ).trim();
    const parsed = JSON.parse(out) as { valid: boolean; issues: Array<{ code: string }> };
    expect(parsed.valid).toBe(false);
    expect(parsed.issues.some((i) => i.code === 'TEXT_OVERLAP')).toBe(true);
  });

  it('allows one bounded repair turn in presentationLoopGuard when Content QA fails', async () => {
    const state = createPresentationLoopState();
    const qaError =
      'Generated PPTX failed content QA:\n- Slide 3 [TEXT_OVERLAP]: Overlapping text shapes: \'UI STATE\' and \'Kropka Animacyjna\'.\nFix these issues and rebuild before marking COMPLETED.';

    const first = handlePresentationToolResult({
      state,
      toolName: 'presentation_create',
      callArgs: { outputPath: 'C:/tmp/a.pptx' },
      callPayload: '{"attempt":1}',
      res: {
        ok: false,
        status: 'error',
        toolName: 'presentation_create',
        source: 'local_fs',
        text: '',
        error: qaError,
        verified: false,
        durationMs: 10,
      },
      taskId: 't1',
      canSeeImages: false,
      emitToolStep: () => undefined,
    });
    expect(first.allowRepairTurn).toBe(true);
    expect(first.failed).toBe(false);
    expect(state.repairCount).toBe(1);
    const second = handlePresentationToolResult({
      state, toolName: 'presentation_create', callArgs: { outputPath: 'C:/tmp/a.pptx' }, callPayload: '{"attempt":2}',
      res: { ok: false, status: 'error', toolName: 'presentation_create', source: 'local_fs', text: '', error: qaError, verified: false, durationMs: 10 },
      taskId: 't1', canSeeImages: false, emitToolStep: () => undefined,
    });
    expect(second.allowRepairTurn).toBe(false);
    expect(second.failed).toBe(true);
  });
});
