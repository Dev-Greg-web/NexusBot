const CLIENT_SECRET_PATTERNS: RegExp[] = [
  /gsk_[A-Za-z0-9_-]{12,}/g,
  /AIza[0-9A-Za-z_-]{16,}/g,
  /sk-or-[A-Za-z0-9_-]{10,}/g,
  /sk-[A-Za-z0-9_-]{12,}/g,
  /ghp_[A-Za-z0-9]{16,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g,
  /postgres(?:ql)?:\/\/[^\s:@]+:[^\s@]+@[^\s]+/gi,
];

export function redactClientError(raw: string): string {
  let out = String(raw ?? '');
  for (const re of CLIENT_SECRET_PATTERNS) {
    out = out.replace(re, '[REDACTED]');
  }
  return out;
}

export function formatUserFriendlyError(raw: string, modelId?: string): string {
  const safe = redactClientError(raw).trim();
  const label = modelId ? ` (${modelId})` : '';

  if (/^this operation was aborted$/i.test(safe) || /timeout|timed out|przekrocz/i.test(safe)) {
    return `Żądanie przekroczyło limit czasu lub zostało przerwane${label}. Kliknij Ponów lub przełącz się na inny model.`;
  }
  if (/wyczerpano limity na wszystkich|all fallback models were exhausted|no remaining capable free models/i.test(safe)) {
    return 'Wyczerpano limity na wszystkich aktywnych kontach AI. Sprawdź limity w Ustawienia → AI Providers lub uruchom lokalną Ollamę.';
  }
  if (/\b429\b|rate.?limit|quota|limit:\s*0/i.test(safe)) {
    return `Przekroczono limit zapytań lub darmowy limit modelu${label}. Poczekaj chwilę albo przełącz się na openrouter/free.`;
  }
  if (/\b401\b|\b403\b|invalid.?api.?key|unauthorized/i.test(safe)) {
    return `Brak uprawnień lub nieprawidłowy klucz API${label}. Sprawdź klucze w Ustawieniach.`;
  }
  if (/\b404\b|model.*not found/i.test(safe)) {
    return `Wybrany model lub zasób nie jest dostępny${label}. Wybierz inny model z katalogu.`;
  }
  if (/unavailable_in_cloud|\b503\b/i.test(safe)) {
    return `Usługa lub narzędzie lokalne jest tymczasowo niedostępne w trybie chmurowym${label}.`;
  }
  if (/ENOENT/i.test(safe)) {
    return `Nie znaleziono wymaganego programu lub pliku systemowego${label}. Sprawdź środowisko uruchomieniowe.`;
  }
  if (/internal(?:\s+server)?\s+error|\b500\b/i.test(safe)) {
    return `Wystąpił wewnętrzny błąd serwera${label}. Spróbuj ponownie za chwilę lub sprawdź logi backendu.`;
  }
  return safe || 'Wystąpił nieoczekiwany błąd.';
}
