import { describe, expect, it } from 'vitest';
import {
  detectSourceTypeAndMime,
  normalizeNotebooksList,
  normalizeSourcesList,
} from '../../modules/workflows/workflowMcpOptions.ts';

describe('workflowMcpOptions helpers', () => {
  it('normalizes notebook lists from CLI, Official, and raw array JSON shapes', () => {
    const official = normalizeNotebooksList(
      JSON.stringify({
        notebooks: [
          { name: 'notebooks/abc-123', displayName: 'Projekt NexusBot', sourceCount: 4 },
        ],
      }),
    );
    expect(official).toEqual([
      { id: 'notebooks/abc-123', title: 'Projekt NexusBot', subtitle: '4 źródeł' },
    ]);

    const cli = normalizeNotebooksList(
      'Some wrapper header\n[{"id":"nb-1","title":"Notatki AI","source_count":2}]',
    );
    expect(cli).toEqual([{ id: 'nb-1', title: 'Notatki AI', subtitle: '2 źródeł' }]);
  });

  it('normalizes sources list from nested notebook response', () => {
    const items = normalizeSourcesList({
      notebook: {
        sources: [
          { id: 'src-1', title: 'Raport.pdf', source_type: 'file' },
          { name: 'notebooks/nb-1/sources/src-2', displayName: 'Film YT', type: 'youtube' },
        ],
      },
    });
    expect(items).toEqual([
      { id: 'src-1', title: 'Raport.pdf', type: 'file' },
      { id: 'notebooks/nb-1/sources/src-2', title: 'Film YT', type: 'youtube' },
    ]);
  });

  it('auto-detects youtube, url, file mimeType, and plain text', () => {
    expect(detectSourceTypeAndMime('https://youtu.be/dQw4w9WgXcQ')).toEqual({
      sourceType: 'youtube',
    });
    expect(detectSourceTypeAndMime('https://www.youtube.com/watch?v=abc')).toEqual({
      sourceType: 'youtube',
    });
    expect(detectSourceTypeAndMime('https://example.com/article')).toEqual({
      sourceType: 'url',
    });
    expect(detectSourceTypeAndMime('C:/docs/raport.pdf')).toEqual({
      sourceType: 'file',
      mimeType: 'application/pdf',
    });
    expect(detectSourceTypeAndMime('/tmp/photo.png')).toEqual({
      sourceType: 'file',
      mimeType: 'image/png',
    });
    expect(detectSourceTypeAndMime('Zwykła notatka tekstowa')).toEqual({
      sourceType: 'text',
    });
  });
});
