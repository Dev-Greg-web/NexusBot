import { ArrowUpRight, Sparkles } from 'lucide-react';
import type { Bot } from '../../types/bot';
import { resolveBotColor } from '../../utils/mascotColor';
import { BotAvatar } from '../BotAvatar';

interface QuickCard {
  title: string;
  desc: string;
  prompt: string;
}

const BOT_QUICK_CARDS: Record<string, QuickCard[]> = {
  'flow-director': [
    { title: 'Wygeneruj grafikę $0 (Nano Banana 3)', desc: 'Darmowy obraz 16:9 w Google Flow', prompt: 'Wygeneruj darmową grafikę w Google Flow (Nano Banana 3, $0, 16:9): minimalistyczne studio AI w stylu dark matte obsidian.' },
    { title: 'Napisz scenariusz rolki 9:16', desc: 'Hook, sceny i CTA pod Reels', prompt: 'Napisz dynamiczny scenariusz rolki 9:16 (30 sekund): mocny hook, 4 krótkie sceny z opisem wizualnym i CTA na końcu.' },
    { title: 'Sprawdź saldo kredytów Google Flow', desc: 'Status sesji i dostępne kredyty', prompt: 'Sprawdź aktywną sesję i aktualne saldo kredytów w Google Flow.' },
    { title: 'Stwórz prompt pod Omni Flash', desc: 'Ruch kamery, światło i styl', prompt: 'Przygotuj profesjonalny prompt wideo pod Omni Flash (8s, 16:9) z ruchem kamery, światłem kinowym i opisem sceny. Nie uruchamiaj płatnej generacji bez mojej zgody.' },
  ],
  'atlas-researcher': [
    { title: 'Deep Research ze źródłami', desc: 'Raport z datami i linkami', prompt: 'Przeprowadź Deep Research na temat najnowszych trendów agentów AI w 2026 roku i podaj sprawdzone źródła z datami.' },
    { title: 'Porównaj 2 technologie', desc: 'Tabela plusów, minusów i zastosowań', prompt: 'Porównaj dwie technologie webowe lub modele AI w czytelnej tabeli: wydajność, ekosystem, koszt i kiedy którą wybrać.' },
    { title: 'Streść link z YouTube', desc: 'Kluczowe wnioski i cytaty', prompt: 'Pomóż mi streścić film z YouTube — poproś o link, a następnie pobierzesz transkrypcję i wypiszesz 5 najważniejszych wniosków.' },
    { title: 'Zapytaj NotebookLM', desc: 'Synteza z Twoich notatników', prompt: 'Sprawdź dostępne notatniki w NotebookLM i przygotuj krótkie podsumowanie źródeł.' },
  ],
  'forge-coder': [
    { title: 'Znajdź symbole w kodzie', desc: 'Szybka nawigacja po repozytorium', prompt: 'Pomóż mi przeanalizować architekturę wybranego modułu i wskaż główne funkcje oraz zależności.' },
    { title: 'Przegląd bezpieczeństwa pliku', desc: 'SSRF, sekrety, walidacja wejść', prompt: 'Przeprowadź audyt bezpieczeństwa wskazanego pliku: sprawdź wycieki sekretów, walidację danych i obsługę błędów.' },
    { title: 'Zaplanuj refaktor', desc: 'Małe, bezpieczne kroki ≤ 300 linii', prompt: 'Zaprojektuj plan refaktoryzacji wybranego komponentu na małe, czytelne pliki ≤ 300 linii bez zmiany zachowania.' },
    { title: 'Napisz testy Vitest', desc: 'Unit testy i przypadki brzegowe', prompt: 'Przygotuj zestaw testów jednostkowych Vitest pokrywających główną ścieżkę i przypadki brzegowe.' },
  ],
  'office-maker': [
    { title: 'Raport PDF', desc: 'Okładka, spis treści i sekcje', prompt: 'Przygotuj profesjonalny raport PDF w stylu executive_navy z okładką, KPI, wnioskami i tabelą podsumowującą.' },
    { title: 'Prezentacja PPTX 10 slajdów', desc: 'Różnorodne layouty i Visual QA', prompt: 'Stwórz prezentację PPTX (10 slajdów) o nowoczesnej architekturze AI z różnorodnymi layoutami i kontrolą jakości Visual QA.' },
    { title: 'Arkusz XLSX z wykresem', desc: 'Dane, formuły i podsumowanie', prompt: 'Utwórz arkusz Excel (XLSX) z tabelą budżetu/KPI, formatowaniem kolumn, wierszem sumy i czytelnym wykresem.' },
    { title: 'Dokument DOCX', desc: 'Sformatowany dokument biznesowy', prompt: 'Przygotuj estetyczny dokument DOCX z nagłówkami, listami, tabelą i sekcją rekomendacji.' },
  ],
  'school-tutor': [
    { title: 'Wyjaśnij temat krok po kroku', desc: 'Proste analogie i przykłady', prompt: 'Wyjaśnij mi krok po kroku trudne zagadnienie — najpierw spytaj o temat i poziom, potem wytłumacz na przykładach.' },
    { title: 'Stwórz fiszki do nauki', desc: 'Pytanie–odpowiedź pod powtórki', prompt: 'Przygotuj zestaw 10 fiszek (pytanie i zwięzła odpowiedź) z wybranego działu do szybkiej powtórki.' },
    { title: 'Quiz sprawdzający', desc: 'Pytania ABCD z wyjaśnieniem', prompt: 'Zrób mi krótki quiz 5 pytań ABCD z wybranego tematu. Czekaj na moje odpowiedzi i tłumacz błędy.' },
    { title: 'Plan nauki przed sprawdzianem', desc: 'Harmonogram na 3 dni', prompt: 'Ułóż konkretny plan powtórek na 3 dni przed sprawdzianem, z krótkimi blokami i zadaniami.' },
  ],
  'inbox-manager': [
    { title: 'Segreguj skrzynkę', desc: 'Priorytety: pilne, ważne, reszta', prompt: 'Pomóż mi posegregować wiadomości: wskaż, które wymagają pilnej odpowiedzi, które można odłożyć, a które zarchiwizować.' },
    { title: 'Szkic odpowiedzi email', desc: 'Rzeczowy i uprzejmy ton', prompt: 'Napisz zwięzły, uprzejmy szkic odpowiedzi email na podstawie wklejonej wiadomości i mojego celu.' },
    { title: 'Podsumuj wątek', desc: 'Decyzje, terminy i otwarte pytania', prompt: 'Streść długi wątek mailowy w 3 sekcjach: kluczowe decyzje, terminy i co muszę teraz zrobić.' },
    { title: 'Follow-up bez narzucania się', desc: 'Krótkie przypomnienie', prompt: 'Przygotuj krótką, naturalną wiadomość follow-up do klienta lub współpracownika po braku odpowiedzi.' },
  ],
  'knowledge-keeper': [
    { title: 'Zapisz notatkę do bazy', desc: 'Tagi, streszczenie i powiązania', prompt: 'Uporządkuj moją notatkę do bazy wiedzy: dodaj tytuł, tagi, kluczowe punkty i krótkie streszczenie.' },
    { title: 'Znajdź powiązania w wiedzy', desc: 'Łączenie wątków i faktów', prompt: 'Przeszukaj dostępną bazę wiedzy i pokaż powiązane notatki, decyzje oraz kontekst dla mojego pytania.' },
    { title: 'Synteza wielu źródeł', desc: 'Jedna spójna karta wiedzy', prompt: 'Połącz kilka moich notatek w jedną czytelną kartę wiedzy bez powtórzeń i z listą najważniejszych wniosków.' },
    { title: 'Przegląd i porządki', desc: 'Luki i przestarzałe wpisy', prompt: 'Pomóż mi przejrzeć strukturę bazy wiedzy i wskaż luki, duplikaty lub tematy do aktualizacji.' },
  ],
  'desktop-pilot': [
    { title: 'Sprawdź stan systemu', desc: 'Procesy, dysk i aktywne okna', prompt: 'Sprawdź podstawowy stan systemu oraz aktywne aplikacje i podsumuj, co wymaga mojej uwagi.' },
    { title: 'Uporządkuj pliki w folderze', desc: 'Plan bez kasowania danych', prompt: 'Zaproponuj bezpieczny plan uporządkowania plików w wybranym folderze według typu i daty przed wykonaniem zmian.' },
    { title: 'Zautomatyzuj powtarzalny krok', desc: 'Krótki skrypt lub procedura', prompt: 'Pomóż mi zautomatyzować powtarzalną czynność na komputerze — zaproponuj najprostsze i bezpieczne rozwiązanie.' },
    { title: 'Zdiagnozuj błąd lokalny', desc: 'Szybka checklista i logi', prompt: 'Pomóż mi zdiagnozować lokalny błąd aplikacji na podstawie komunikatu lub logów, krok po kroku.' },
  ],
  'growth-strategist': [
    { title: 'Plan wzrostu na 30 dni', desc: 'Kanały, cele i metryki KPI', prompt: 'Zaprojektuj konkretny 30-dniowy plan wzrostu produktu/usługi z priorytetami, kanałami i mierzalnymi KPI.' },
    { title: 'Analiza oferty i pozycjonowania', desc: 'Propozycja wartości i USP', prompt: 'Przeanalizuj moją ofertę i wskaż, jak wyostrzyć propozycję wartości, przekaz oraz przewagę konkurencyjną.' },
    { title: 'Pomysły na kampanię', desc: 'Hooki, formaty i testy A/B', prompt: 'Zaproponuj 5 pomysłów na kampanię promocyjną z mocnymi hookami, formatami treści i hipotezą do testu A/B.' },
    { title: 'Optymalizacja konwersji', desc: 'Szybkie wygrane w lejku', prompt: 'Wskaż 5 najszybszych usprawnień konwersji na stronie lub w lejku sprzedażowym wraz z przewidywanym efektem.' },
  ],
};

const DEFAULT_CARDS: QuickCard[] = [
  { title: 'Zacznij od planu kroków', desc: 'Przejrzysta lista zadań przed akcją', prompt: 'Najpierw przedstaw zwięzły plan kroków dla mojego zadania i zapytaj o potwierdzenie przed działaniem.' },
  { title: 'Szybka analiza problemu', desc: 'Konkretne wnioski i rekomendacje', prompt: 'Pomóż mi rozbić mój problem na czynniki pierwsze i zaproponuj 3 konkretne rozwiązania.' },
  { title: 'Uporządkuj notatki', desc: 'Struktura, punkty i podsumowanie', prompt: 'Przekształć moje notatki w czytelną strukturę z nagłówkami, listą działań i krótkim podsumowaniem.' },
  { title: 'Burza mózgów', desc: 'Świeże pomysły i alternatywy', prompt: 'Zróbmy krótką burzę mózgów: zaproponuj 5 niestandardowych pomysłów z oceną ich trudności.' },
];

interface EmptyBotHeroProps {
  bot: Bot;
  onQuickPrompt: (prompt: string) => void;
  onOpenDetails: () => void;
}

export function EmptyBotHero({ bot, onQuickPrompt, onOpenDetails }: EmptyBotHeroProps) {
  const palette = resolveBotColor(bot.color, bot.customColor, bot.avatarColor).palette;
  const glowColor = bot.avatarColor || bot.customColor || '#3B82F6';
  const cards = BOT_QUICK_CARDS[bot.id] ?? DEFAULT_CARDS;

  return (
    <div className="m-auto flex w-full max-w-2xl flex-col items-center px-2 py-6 text-center">
      <div className="relative flex items-center justify-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute h-40 w-40 rounded-full opacity-25 blur-3xl"
          style={{ background: `radial-gradient(circle, ${glowColor} 0%, transparent 72%)` }}
        />
        <div className="relative">
          <BotAvatar icon={bot.icon} color={bot.color} avatarColor={bot.avatarColor} customColor={bot.customColor} size="xl" />
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        <h1 className="text-[24px] font-semibold tracking-tight text-zinc-100">{bot.name}</h1>
        <span
          className="rounded-full border border-white/[0.08] px-2.5 py-0.5 text-[11px] font-medium"
          style={{ backgroundColor: palette.softBg, color: palette.badgeText }}
        >
          {bot.category}
        </span>
      </div>

      <p className="mt-2 max-w-lg text-[13.5px] leading-relaxed text-zinc-400">
        {bot.description || 'Twój wyspecjalizowany asystent NEXUS. Wybierz kartę poniżej lub napisz własne polecenie.'}
      </p>

      {bot.instructions && (
        <button
          type="button"
          onClick={onOpenDetails}
          className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#141417] px-3 py-1 text-[11px] text-zinc-300 transition-colors hover:border-[#3B82F6]/40 hover:text-white cursor-pointer"
        >
          <Sparkles className="h-3 w-3 text-[#3B82F6]" />
          Instrukcje aktywne · podgląd
        </button>
      )}

      <div className="mt-7 grid w-full grid-cols-1 gap-2.5 text-left sm:grid-cols-2">
        {cards.map((card) => (
          <button
            key={card.title}
            type="button"
            onClick={() => onQuickPrompt(card.prompt)}
            className="group flex flex-col gap-1 rounded-2xl border border-white/[0.08] bg-[#141417] p-3.5 transition-all hover:border-[#3B82F6]/45 hover:bg-[#1B1B20] cursor-pointer"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-zinc-100 group-hover:text-white">{card.title}</span>
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-[#3B82F6]" />
            </div>
            <span className="text-[11.5px] text-zinc-400">{card.desc}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
