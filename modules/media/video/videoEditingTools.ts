import type { NormalizedComputerTool } from '../../../shared/contracts/computerUseTypes.ts';

export const VIDEO_EDITING_TOOLS: NormalizedComputerTool[] = [
  {
    name: 'video_probe_media',
    source: 'local_fs',
    title: 'Probe Media File Parameters',
    description:
      'Uses ffprobe to inspect actual duration, resolution, FPS, video/audio codecs, and bitrate of source media files inside approved directories.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        filePaths: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'Absolute paths to media files.' },
      },
      required: ['filePaths'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'video_plan_edit',
    source: 'local_fs',
    title: 'Validate & Build Intelligent Edit Plan',
    description:
      'Probes real source clips and validates a structured video Edit Plan (concept, target duration, ordered scenes with trim bounds, captions, music, transitions, export spec) before creating the Resolve timeline.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        concept: { type: 'string' },
        targetDurationSec: { type: 'number' },
        scenes: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['filePath', 'purpose'],
            properties: {
              filePath: { type: 'string' },
              startSec: { type: 'number' },
              endSec: { type: 'number' },
              purpose: { type: 'string' },
              caption: { type: 'string' },
              transition: { type: 'string' },
            },
          },
        },
        musicPath: { type: 'string' },
        exportSpec: { type: 'object' },
      },
      required: ['concept', 'targetDurationSec', 'scenes'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'davinci_probe_environment',
    source: 'local_fs',
    title: 'Probe DaVinci Resolve Environment & Live API',
    description:
      'Detects DaVinci Resolve installation, Python, DaVinciResolveScript.py, ffmpeg/ffprobe, and checks whether a live Resolve scripting session is connected.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    requiredPermission: 'computer.observe',
    mutating: false,
    sensitive: false,
  },
  {
    name: 'davinci_project_action',
    source: 'local_fs',
    title: 'DaVinci Resolve Project Action',
    description:
      'Creates, opens, saves, or configures a DaVinci Resolve project via the official scripting API. Protects existing projects from accidental overwrite unless overwriteExisting: true.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['create', 'open', 'save', 'get_settings', 'set_settings'] },
        projectName: { type: 'string' },
        overwriteExisting: { type: 'boolean' },
        autoLaunch: { type: 'boolean' },
        fps: { type: 'number' },
        width: { type: 'number' },
        height: { type: 'number' },
      },
      required: ['action'],
    },
    requiredPermission: 'computer.windows',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'davinci_import_media',
    source: 'local_fs',
    title: 'Import Media into DaVinci Resolve',
    description:
      'Imports approved source video/audio/image files into the active DaVinci Resolve Media Pool without modifying or deleting originals.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        filePaths: { type: 'array', minItems: 1, items: { type: 'string' } },
        binName: { type: 'string' },
      },
      required: ['filePaths'],
    },
    requiredPermission: 'computer.files.read',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'davinci_build_timeline',
    source: 'local_fs',
    title: 'Build DaVinci Resolve Timeline',
    description:
      'Creates a timeline in the active Resolve project, appends trimmed clips in order, and attaches cut/caption/music markers.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        timelineName: { type: 'string' },
        clips: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['filePath'],
            properties: {
              filePath: { type: 'string' },
              startFrame: { type: 'number' },
              endFrame: { type: 'number' },
              label: { type: 'string' },
            },
          },
        },
        markers: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['frame', 'name'],
            properties: {
              frame: { type: 'number' },
              color: { type: 'string' },
              name: { type: 'string' },
              note: { type: 'string' },
            },
          },
        },
      },
      required: ['timelineName', 'clips'],
    },
    requiredPermission: 'computer.windows',
    mutating: true,
    sensitive: false,
  },
  {
    name: 'davinci_render_export',
    source: 'local_fs',
    title: 'Render & Export Video from DaVinci Resolve',
    description:
      'Queues and runs a Resolve render job into an approved directory, polling until complete and calling StopRendering on cancel/Emergency Stop.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        outputDir: { type: 'string' },
        fileName: { type: 'string' },
        format: { type: 'string' },
        codec: { type: 'string' },
        presetName: { type: 'string' },
        width: { type: 'number' },
        height: { type: 'number' },
        fps: { type: 'number' },
      },
      required: ['outputDir', 'fileName'],
    },
    requiredPermission: 'computer.files.write',
    mutating: true,
    sensitive: true,
  },
  {
    name: 'video_verify_export',
    source: 'local_fs',
    title: 'Verify Exported Video & Extract Preview Frames',
    description:
      'Independently verifies an exported video file with ffprobe/ffmpeg: existence, non-zero size, playable stream, expected duration, audio presence, black-frame detection, and PNG preview frames for Visual QA.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        filePath: { type: 'string' },
        expectedMinDurationSec: { type: 'number' },
        expectedMaxDurationSec: { type: 'number' },
        expectAudio: { type: 'boolean' },
      },
      required: ['filePath'],
    },
    requiredPermission: 'computer.files.read',
    mutating: false,
    sensitive: false,
  },
];
