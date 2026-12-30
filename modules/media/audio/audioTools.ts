import type { NormalizedComputerTool } from '../../../shared/contracts/computerUseTypes.ts';

export const AUDIO_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'audio_tts_speak',
    source: 'local_fs',
    title: 'Synthesize Speech (edge_tts)',
    description:
      'Generate a real MP3 speech file using the locally installed edge_tts engine and verify the output with ffprobe. Refuses to overwrite an existing file unless overwrite=true. Transcription (STT) is not provided.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['text', 'outputPath'],
      properties: {
        text: { type: 'string', description: 'Text to synthesize into speech (1–4000 chars).' },
        outputPath: { type: 'string', description: 'Output .mp3 path inside an approved directory.' },
        voice: { type: 'string', description: 'Edge neural voice name (default pl-PL-ZofiaNeural).' },
        rate: { type: 'string', description: 'Optional speaking rate adjustment, e.g. "+0%", "-10%", "+15%".' },
        overwrite: { type: 'boolean', description: 'Explicitly allow overwriting an existing file (default false).' },
      },
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: false,
  },
];
