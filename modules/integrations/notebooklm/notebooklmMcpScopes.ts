export type NotebookLmScopeId =
  | 'mcp:notebooklm:librarian'
  | 'mcp:notebooklm:researcher'
  | 'mcp:notebooklm:studio';

export const NOTEBOOKLM_SCOPE_ALLOWLIST: Record<NotebookLmScopeId, readonly string[]> = {
  'mcp:notebooklm:librarian': [
    'notebook_list',
    'notebook_get',
    'notebook_create',
    'notebook_rename',
    'notebook_delete',
    'source_list',
    'source_add_text',
    'source_add_url',
    'source_add_drive',
    'source_add_file',
    'source_delete',
    'source_status',
  ],
  'mcp:notebooklm:researcher': [
    'notebook_query',
    'notebook_list',
    'notebook_get',
    'source_list',
    'research_start',
    'research_status',
    'research_import',
  ],
  'mcp:notebooklm:studio': [
    'audio_overview_create',
    'report_create',
    'quiz_create',
    'flashcards_create',
    'mind_map_create',
    'slide_deck_create',
    'infographic_create',
    'studio_status',
    'artifact_download',
  ],
};

export function getNotebookLmAllowlist(scope: NotebookLmScopeId): readonly string[] {
  return NOTEBOOKLM_SCOPE_ALLOWLIST[scope] ?? [];
}
