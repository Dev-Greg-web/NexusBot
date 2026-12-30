import type { NormalizedComputerTool } from '../../../shared/contracts/computerUseTypes.ts';

export const NOTEBOOKLM_SUPPORTED_EXTENSIONS = ['.pdf', '.txt', '.md', '.docx', '.mp3', '.wav', '.m4a'] as const;
export const NOTEBOOKLM_MAX_SOURCE_BYTES = 200 * 1024 * 1024;
export const NOTEBOOKLM_BASE_URL = 'https://notebooklm.google.com';

export const NOTEBOOKLM_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'notebooklm_prepare_sources',
    source: 'local_fs',
    title: 'Prepare NotebookLM Source Files',
    description:
      'Validates local PDF/TXT/MD/DOCX/audio files inside approved directories for import into Google NotebookLM. Returns verified source manifest without modifying or deleting files.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        paths: {
          type: 'array',
          minItems: 1,
          items: { type: 'string' },
          description: 'Absolute paths to source files inside approved directories.',
        },
      },
      required: ['paths'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'notebooklm_open',
    source: 'local_fs',
    title: 'Open Google NotebookLM in Browser',
    description:
      'Opens Google NotebookLM (or a specific notebook URL) in the default browser under NEXUS lifecycle tracking. Never bypasses Google sign-in; reports whether user login verification is needed.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        notebookUrl: {
          type: 'string',
          description: 'Optional URL starting with https://notebooklm.google.com.',
        },
        notebookTitle: {
          type: 'string',
          description: 'Optional target notebook title for workflow context.',
        },
      },
    },
    requiredPermission: 'computer.windows',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'notebooklm_verify_output',
    source: 'local_fs',
    title: 'Verify NotebookLM Output Document',
    description:
      'Independently verifies that a saved NotebookLM summary, notes, or study guide file exists, is non-empty, and contains expected keywords.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        outputPath: {
          type: 'string',
          description: 'Absolute path to the saved output file inside an approved directory.',
        },
        minBytes: {
          type: 'number',
          description: 'Minimum expected file size in bytes (default 32).',
        },
        expectedKeywords: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional keywords/headings expected in the saved output.',
        },
      },
      required: ['outputPath'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
];
