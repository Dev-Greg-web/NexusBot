# Wydawanie aktualizacji NEXUS (.exe + Auto-Update)

Aplikacja desktopowa Windows sprawdza aktualizacje z **GitHub Releases** (`Dev-Greg-web/NexusBot`) wyłącznie w spakowanym buildzie (`app.isPackaged === true`). Nigdy nie restartuje się automatycznie — pokazuje dyskretny pasek z przyciskami **Pobierz aktualizację** oraz **Zainstaluj i zrestartuj**.

## Jak wydać nową wersję (4 kroki)

1. **Podbij numer wersji** w [package.json](../package.json) (np. `"version": "1.0.1"`).
2. **Zbuduj instalator Windows** (`CSC_IDENTITY_AUTO_DISCOVERY=false` dla niepodpisanego buildu NSIS):
   ```powershell
   $env:CSC_IDENTITY_AUTO_DISCOVERY='false'
   npm run build:exe
   ```
3. **Utwórz nowy Release** na GitHubie (`https://github.com/Dev-Greg-web/NexusBot/releases/new`) z tagiem **`v1.0.1`** (zgodnym z `version` w `package.json`).
4. **Wgraj wszystkie 3 pliki** z folderu `release/`:
   - `NEXUS-Setup-1.0.1.exe`
   - `NEXUS-Setup-1.0.1.exe.blockmap`
   - **`latest.yml`** *(niezbędny dla `electron-updater` — zawiera wersję i sumę SHA-512)*

Po opublikowaniu wydania zainstalowane aplikacje wykryją je automatycznie przy kolejnym uruchomieniu (po 5 s) lub po kliknięciu **Sprawdź aktualizacje** w menu zasobnika.

## Weryfikacja integralności (build bez certyfikatu)
- `verifyUpdateCodeSignature` jest ustawione na `false` (ponieważ build `.exe` jest niepodpisany).
- `electron-updater` nadal weryfikuje integralność pobranego instalatora na podstawie sumy **SHA-512** z pliku `latest.yml`.
