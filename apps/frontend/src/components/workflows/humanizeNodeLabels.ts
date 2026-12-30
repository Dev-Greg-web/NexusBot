export interface HumanizedToolInfo {
  title: string;
  subtitle: string;
}

export interface FieldPresetOption {
  value: string;
  label: string;
}

export interface HumanizedFieldInfo {
  label: string;
  placeholder: string;
  advanced?: boolean;
  presetOptions?: FieldPresetOption[];
}

const TOOL_MAP: Record<string, HumanizedToolInfo> = {
  // Google Flow
  flow_generate_image: { title: 'Wygeneruj obraz ($0)', subtitle: 'Darmowy obraz Nano Banana' },
  flow_generate_images_batch: { title: 'Seria obrazów ($0)', subtitle: 'Do 4 obrazów naraz' },
  flow_generate_video: { title: 'Wygeneruj wideo', subtitle: 'Klip wideo w Google Flow' },
  flow_credits: { title: 'Sprawdź kredyty Flow', subtitle: 'Pokazuje ile masz kredytów' },
  flow_check_session: { title: 'Sprawdź logowanie Flow', subtitle: 'Weryfikuje połączenie z kontem' },
  flow_guard_status: { title: 'Limity bezpieczeństwa Flow', subtitle: 'Sprawdza dzienne i godzinowe limity' },

  // NotebookLM (Official & CLI)
  list_notebooks: { title: 'Lista notatników', subtitle: 'Pobiera Twoje notatniki' },
  notebook_list: { title: 'Lista notatników', subtitle: 'Pobiera Twoje notatniki' },
  get_notebook: { title: 'Pobierz notatnik', subtitle: 'Odczytuje szczegóły notatnika' },
  notebook_get: { title: 'Pobierz notatnik', subtitle: 'Odczytuje szczegóły notatnika' },
  create_notebook: { title: 'Nowy notatnik', subtitle: 'Tworzy nowy pusty notatnik' },
  notebook_create: { title: 'Nowy notatnik', subtitle: 'Tworzy nowy pusty notatnik' },
  update_notebook: { title: 'Zmień nazwę notatnika', subtitle: 'Aktualizuje tytuł notatnika' },
  notebook_rename: { title: 'Zmień nazwę notatnika', subtitle: 'Aktualizuje tytuł notatnika' },
  ask_notebook: { title: 'Zapytaj notatnik', subtitle: 'Odpowiedź na podstawie Twoich źródeł' },
  notebook_query: { title: 'Zapytaj notatnik', subtitle: 'Odpowiedź na podstawie Twoich źródeł' },
  create_source: { title: 'Dodaj źródło', subtitle: 'Dodaje stronę WWW, YouTube lub tekst' },
  source_add: { title: 'Dodaj źródło', subtitle: 'Dodaje stronę WWW, YouTube lub tekst' },
  upload_source: { title: 'Wyślij plik do notatnika', subtitle: 'Wgrywa PDF, Word, obraz lub audio' },
  list_sources: { title: 'Lista źródeł', subtitle: 'Pokazuje materiały w notatniku' },
  source_list: { title: 'Lista źródeł', subtitle: 'Pokazuje materiały w notatniku' },
  get_source: { title: 'Szczegóły źródła', subtitle: 'Sprawdza status przetwarzania źródła' },
  read_source_content: { title: 'Odczytaj tekst źródła', subtitle: 'Pobiera treść wybranego materiału' },
  source_get_content: { title: 'Odczytaj tekst źródła', subtitle: 'Pobiera treść wybranego materiału' },
  studio_create: { title: 'Utwórz materiał (Studio)', subtitle: 'Podcast, wideo, quiz, fiszki, raport lub slajdy' },
  download_artifact: { title: 'Pobierz wynik (Studio)', subtitle: 'Zapisuje wygenerowany materiał na dysku' },
  research_start: { title: 'Głęboki research', subtitle: 'Szuka nowych źródeł w sieci lub na Dysku' },
};

const MIME_OPTIONS: FieldPresetOption[] = [
  { value: 'application/pdf', label: 'Dokument PDF' },
  { value: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Dokument Word (DOCX)' },
  { value: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', label: 'Prezentacja (PPTX)' },
  { value: 'text/plain', label: 'Zwykły tekst (TXT)' },
  { value: 'text/markdown', label: 'Notatka Markdown (MD)' },
  { value: 'image/png', label: 'Obraz PNG' },
  { value: 'image/jpeg', label: 'Obraz JPG' },
  { value: 'audio/mpeg', label: 'Nagranie audio (MP3)' },
];

const ADVANCED_FIELDS = new Set([
  'pageSize', 'pageToken', 'updateMask', 'workdir', 'filter', 'source_ids',
  'confirm', 'offset', 'maxLength', 'source_type', 'mimeType', 'mime_type',
]);

export function humanizeToolTitle(toolName?: string): HumanizedToolInfo {
  if (!toolName) return { title: 'Narzędzie', subtitle: 'Gotowe do uruchomienia' };
  const hit = TOOL_MAP[toolName];
  if (hit) return hit;
  const clean = toolName.replace(/_/g, ' ').trim();
  return {
    title: clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : toolName,
    subtitle: 'Gotowe do uruchomienia',
  };
}

export function humanizeField(key: string, rawDescription?: string): HumanizedFieldInfo {
  if (ADVANCED_FIELDS.has(key)) {
    const clean = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
    return {
      label: clean.charAt(0).toUpperCase() + clean.slice(1),
      placeholder: 'Opcjonalne ustawienie techniczne',
      advanced: true,
    };
  }

  switch (key) {
    case 'parent':
    case 'notebook_id':
    case 'notebook':
      return { label: 'Notatnik', placeholder: 'Wpisz ID notatnika lub podepnij z poprzedniego kroku' };
    case 'name':
      return { label: 'Nazwa lub ID', placeholder: 'Np. nazwa zasobu z poprzedniego kroku' };
    case 'source':
    case 'source_url':
      return { label: 'Link lub tekst źródła', placeholder: 'Wklej adres strony, YouTube albo tekst' };
    case 'content':
      return { label: 'Plik lub treść', placeholder: 'Wybierz treść lub przekaż z poprzedniego kroku' };
    case 'mimeType':
    case 'mime_type':
      return { label: 'Typ pliku', placeholder: 'Wybierz typ pliku', presetOptions: MIME_OPTIONS };
    case 'displayName':
    case 'title':
      return { label: 'Nazwa (opcjonalnie)', placeholder: 'Jak ma się nazywać?' };
    case 'query':
    case 'prompt':
    case 'focus_prompt':
      return { label: 'Pytanie / opis', placeholder: 'Napisz prostym językiem, czego potrzebujesz...' };
    case 'jobs':
      return { label: 'Lista obrazów do zrobienia', placeholder: 'Wpisz listę lub podepnij z poprzedniego kroku' };
    case 'parallel':
      return { label: 'Ile obrazów naraz (1–4)', placeholder: 'np. 4' };
    case 'out_path':
      return { label: 'Gdzie zapisać plik', placeholder: 'np. out/wynik.png' };
    case 'log_lines':
      return { label: 'Ile ostatnich wpisów pokazać', placeholder: '5' };
    default: {
      const clean = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
      const label = clean.charAt(0).toUpperCase() + clean.slice(1);
      const shortHint = rawDescription && rawDescription.length <= 70 ? rawDescription : 'Wpisz wartość lub podepnij z poprzedniego kroku';
      return { label, placeholder: shortHint };
    }
  }
}
