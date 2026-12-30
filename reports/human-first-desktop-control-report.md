# Human-first Desktop Control — raport wdrożenia

## Status

**Częściowo zakończone.** Poprawki Focus Guard, request-to-control i odzyskiwania odmowy przechodzą testy. Desk-mcp jest teraz połączony, ale realny E2E czeka na jawne zatwierdzenie użytkownika w UI NEXUS-a.

## Diagnoza

- Wcześniejszy cykl Computer Use mógł wysłać mutującą akcję GUI w trybie Cooperative po automatycznej zgodzie runtime. Sam start narzędzia nie powinien był wystarczać do uzyskania lease.
- Poprzedni Electron overlay był pełnoekranowym oknem click-through z animacją kursora zamiast rzeczywistego wskaźnika. Nie miał widocznej ścieżki decyzji ani szybkiego odzyskania kontroli. Zakończenie zadania mogło też ustawić okno NEXUS na pierwszym planie.
- Pierwszy test z akceptacją nie wykonał wpisania. W logu zadania `task-1798152794790-76vle` wystąpiło `RESUME_REQUIRES_FOCUS_VALIDATION`, a następnie pętla oznaczyła ponowienie jako `Repeated or out-of-order computer_type request rejected.` Nie doszło do wysłania tekstu do Notatnika.
- Przyczyną tego błędu kolejności było utworzenie zgody przed obserwacją aktywnego okna. Arbiter wymagał kontekstu okna dla Focus Guard, ale obserwacja następowała dopiero po nieudanej mutacji.
- Brak widocznego kursora wynikał ze starego pełnoekranowego overlay i używania symulowanej animacji zamiast rzeczywistego kursora. Dostępność zrzutu ekranu zależy od desk-mcp i nie jest gwarantowana. Podczas końcowej próby CUA dostęp do lokalnej karty aplikacji był niedostępny, a zrzut wskazał ekran logowania ChatGPT, nie okno testowe.

## Zmiany

- `server/computer-use/computerUseService.ts`: mutująca akcja najpierw wykonuje tylko do odczytu `computer_active_window`; zapisuje obserwowany tytuł dla panelu i dopiero potem prosi o zgodę. Ten sam `taskId` jest przekazywany przez zgodę, arbiter i dispatch.
- `server/computer-use/desktopFocusGuard.ts`: jawnie zatwierdzone `computer_focus` i `computer_launch` aktualizują kontekst okna po potwierdzonym wyniku operacji.
- `server/__tests__/desktopFocusGuard.test.ts`: dodano regresję dla obserwacji przed akcją i zatwierdzonej zmiany okna.
- `server/computer-use/computerUseService.ts`: odmowa jest zapamiętywana dla konkretnego `taskId` + `executionId` + narzędzia; nowa egzekucja może ponownie poprosić użytkownika.
- `server/__tests__/desktopControlDenialScope.test.ts`: sprawdza blokadę ponownego promptu dla tej samej egzekucji i nową prośbę w kolejnej egzekucji.
- `vitest.config.ts` / `vitest.setup.ts`: wszystkie testy dostają bazę SQLite in-memory, aby nie zmieniały stanu Emergency Stop działającej aplikacji.
- `server/__tests__/browserToolContract.test.ts`, `masterReliability.test.ts`, `reliabilityAcceptanceGate.test.ts`: fixture'y mają jawne permission mapy zamiast polegać na konfiguracji z istniejącej bazy.
- `ARCHITECTURE.md`: opisuje preflight, walidację po zgodzie oraz ograniczenia systemu.
- Wcześniejsze zmiany w panelu React, Electron Dock i overlay udostępniają decyzję o kontroli, status, reclaim i skrót awaryjny; usunięto deklaracje o symulowanym drugim kursorze.

## Zachowanie po poprawce

Kolejność mutującej akcji jest teraz: obserwacja aktywnego okna bez wejścia GUI → prośba o kontrolę → jawna decyzja → ponowna walidacja Focus Guard → jednorazowa mutująca akcja pod lease → zwolnienie lease. Nieobecny lub nieprawidłowy wynik preflight blokuje akcję.

Dotychczasowe mechanizmy reclaim i Emergency Stop pozostają w jednym arbiterze. Reclaim unieważnia zgodę i blokuje kolejne akcje. Desk-mcp może jednak dokończyć już przyjętą operację; runtime nie potwierdza jej anulowania.

## Weryfikacja

- `npx vitest run server/__tests__/desktopControlArbiter.test.ts server/__tests__/desktopControlArbiterHardening.test.ts server/__tests__/desktopFocusGuard.test.ts server/__tests__/deskMcpExecutionLifecycle.test.ts` — **PASS**, 4 pliki, 29 testów (wcześniejszy przebieg).
- `npx vitest run server/__tests__/desktopControlDenialScope.test.ts` — **PASS**, 1 test.
- `npm test -- --maxWorkers=1` — pierwszy przebieg: 504/505; test `workflowContinuation` przekroczył limit 5 s podczas równoległego builda. Odtworzenie samego testu: **PASS, 4,155 ms**. Pełny rerun bez builda równolegle: **PASS, 76 plików, 505/505**, 250,44 s.
- Root cause poprzedniego wycieku Emergency Stop: testy domyślnie używały `data/nexus.db` działającego backendu. Test setup kieruje teraz testy do SQLite in-memory; testy z własnymi ścieżkami nadal używają explicit `initDatabase(customPath)`.
- Po pełnym rerunie API działającego backendu nadal raportowało `emergencyStopped=false`, `owner=IDLE`, brak lease i brak oczekujących zgód. Izolacja testów nie zmieniła stanu Emergency Stop działającej aplikacji.
- `npm run typecheck:server` — **PASS**.
- `npm run build` — **PASS**; Vite zgłosił ostrzeżenie o bundlu JavaScript powyżej 500 kB.
- `git diff --check` — **PASS**; Git zgłosił ostrzeżenia o normalizacji LF/CRLF.
- Rzeczywisty Windows E2E — **NOT RUN / brak decyzji użytkownika**. Backend odpowiada, Emergency Stop jest nieaktywny, desk-mcp jest połączony, proces Electron companion działa. Dwie prośby o uruchomienie Notatnika wygasły po 120 s bez decyzji; obie odpowiedzi API miały `status=blocked` i `GUI_PERMISSION_DECLINED`, a przed wygaśnięciem lease pozostawał `IDLE`. Nie wykonano akcji GUI. Aktywne okno nadal należy do użytkownika, a źródło zrzutu ekranu jest niedostępne. Nie ponawiam prośby automatycznie. Test sekwencji zgody, wpisania, reclaim i wznowienia wymaga, aby użytkownik był obecny w UI i jawnie kliknął „Przekaż kontrolę”.
- Mockowe i ukierunkowane testy Focus Guard nie są traktowane jako realny E2E.

## Ograniczenia i pozostałe prace

- Nie potwierdzono w rzeczywistym Windows UI, że użytkownik może w każdym trybie pełnoekranowym odzyskać kontrolę skrótem; Windows i Electron mogą rezerwować skrót.
- Rzeczywisty kursor/podgląd ekranu zależą od źródła obrazu desk-mcp. UI nie symuluje kursora.
- Należy zweryfikować w UI aktywne okno testowe, jedną bezpieczną akcję, reclaim przed kolejną akcją, ponowną prośbę dla nowej egzekucji i zwolnienie lease. Nie wolno używać aktywnego okna użytkownika jako celu testowego.
