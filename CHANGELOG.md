# Historia zmian NEXUS

Wszystkie istotne zmiany w aplikacji desktopowej i webowej **NEXUS** są dokumentowane w tym pliku.

## v1.1.0 — 2027-01-01

### Nowości
- **Autonomiczny workflow Gemini Pro Web**: pełne wsparcie dla generowania MP4, MD Promptbooka oraz automatycznego podkładu audio (Lyria) z interaktywnym HUD w pływającym Docku.
- **Nowe Video Studio**: przeprojektowany interfejs tworzenia wideo z **15 stylami wizualnymi i podglądem na żywo**, zapisanymi szablonami workflow oraz ścieżką CinematicSceneIR (MapLibre 3D, motion-blur, SFX).
- **Nowa identyfikacja wizualna (`Node N`)**: geometryczne logo `Node N` oraz odświeżone ikony dla aplikacji desktopowej Windows `.exe`, Docka i wersji webowej.
- **Bezpieczny import kluczy `.env` (`EnvImport`)**: szybki import wielu kluczy API naraz do zaszyfrowanego skarbca backendu.
- **Tryb `PERSISTENT`**: trwałe misje i zadania działające stabilnie w tle między sesjami.

### Ulepszenia i poprawki
- Płynniejsze przekazywanie kontroli nad pulpitem (`DesktopControlHandoff`) oraz ujednolicony baner Computer Use.
- Ujednolicone nazewnictwo **NEXUS Live** w całym interfejsie i dokumentacji.

## v1.0.3 — 2026-12-31

### Nowości
- **Pływający Dock / Dynamic Island w instalatorze `.exe`**: uruchamia się automatycznie w pakowanej aplikacji desktopowej.
- **Motion Studio (Remotion + SFX + Vision loop)**: silnik renderowania i weryfikacji wizualnej scen.
- **Pełna responsywność mobilna (`360–1440px`)**: dolna nawigacja (`MobileBottomNav`), wysuwany drawer boczny oraz dolne panele (bottom sheets).

### Ulepszenia i poprawki
- Automatyczna synchronizacja wersji `package.json` z tagów git `v*` w workflow GitHub Actions (`release.yml`) na Node 24.
- Obsługa `S3_ENDPOINT` (Backblaze B2) oraz automatyczna rotacja wielu kluczy API.

## v1.0.0 — 2026-12-30

### Pierwsze wydanie publiczne NEXUS
- **Wieloagentowy orchestrator**: zarządzanie wyspecjalizowanymi botami, delegowanie zadań, Mission Control oraz wspólny kontekst.
- **Smart Router i szyfrowany skarbiec kluczy**: obsługa wielu dostawców AI z automatycznym fallbackiem i ochroną przed błędami `429`.
- **Computer Use i przeglądarka CDP**: kontrolowane operacje na pulpicie i w przeglądarce z przyciskiem awaryjnego zatrzymania (`EMERGENCY STOP`).
- **Media Vault, Learning Studio, Workflows i Zaplanowane zadania**: kompletny ekosystem pracy z plikami, wiedzą i automatyzacją.
- **Instalator Windows `.exe` z auto-update**: bezpieczna weryfikacja SHA-512 przez `latest.yml` w GitHub Releases.
