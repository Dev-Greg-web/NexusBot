import type { NormalizedComputerTool } from '../../../shared/contracts/computerUseTypes.ts';
import { DEFAULT_ACTIVE_GEMINI_MODEL } from '../../../shared/providers/deprecatedModels.ts';

export const GEMINI_WEB_URL = 'https://gemini.google.com';

export const GEMINI_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'gemini_inspect_session',
    source: 'local_fs',
    title: 'Inspect Gemini API & Browser Session Readiness',
    description:
      'Reports whether a Gemini API key is configured in NEXUS vault (boolean only, never returns key material) and whether desk-mcp GUI automation is available for https://gemini.google.com.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
    requiredPermission: 'computer.observe',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'gemini_open_web',
    source: 'local_fs',
    title: 'Open Google Gemini Web Interface',
    description:
      'Opens https://gemini.google.com in the user browser under NEXUS lifecycle tracking. Never bypasses login; reminds the agent to verify an active signed-in session.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        url: {
          type: 'string',
          description: 'Optional URL starting with https://gemini.google.com.',
        },
      },
    },
    requiredPermission: 'computer.windows',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'gemini_analyze_files',
    source: 'local_fs',
    title: 'Analyze Files via Gemini',
    description:
      'Validates approved local files and performs real document/multimodal analysis via the official Gemini API when configured. When no API key is configured, returns requiresWebSession: true with validated metadata so Computerius uses the browser workflow without faking results.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        filePaths: {
          type: 'array',
          minItems: 1,
          items: { type: 'string' },
          description: 'Absolute paths to files inside approved directories.',
        },
        prompt: {
          type: 'string',
          description: 'Analysis, comparison, or extraction prompt.',
        },
        modelId: {
          type: 'string',
          description: `Optional Gemini model ID (default: ${DEFAULT_ACTIVE_GEMINI_MODEL}).`,
        },
      },
      required: ['filePaths', 'prompt'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'gemini_verify_report',
    source: 'local_fs',
    title: 'Verify Gemini Output Report',
    description:
      'Verifies a saved report file exists, has non-zero size, and passes format integrity checks (OOXML ZIP + word/document.xml for .docx, %PDF- header for .pdf, non-empty UTF-8 for text/md/html).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        outputPath: {
          type: 'string',
          description: 'Absolute path to the output report file.',
        },
      },
      required: ['outputPath'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
];
