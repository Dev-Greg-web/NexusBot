import { resolvePythonBin } from '../../shared/utils/pythonBin.ts';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { getAudioCapabilitySnapshot } from '../media/audio/audioService.ts';
import type { CapabilityState, CapabilityStateFlags, ComputeriusSpecializationStatus } from '../../shared/contracts/computerUseTypes.ts';
import { ComputerUseRepository } from './computerUseRepo.ts';
import { deskMcpManager } from './deskMcpManager.ts';
import { getDocumentFormatsCapabilitySnapshot } from '../documents/documentService.ts';
import { getGeminiCapabilitySnapshot } from '../integrations/gemini/geminiService.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { getNotebookLmCapabilitySnapshot } from '../integrations/notebooklm/notebooklmService.ts';
import { getDaVinciCapabilitySnapshot, getVideoEditingCapabilitySnapshot } from '../media/video/videoEditingService.ts';

const CAPABILITY_CACHE_TTL_MS = 30_000;
let cachedProbes: {
  at: number;
  vid: ReturnType<typeof getVideoEditingCapabilitySnapshot>;
  dvr: ReturnType<typeof getDaVinciCapabilitySnapshot>;
  docs: ReturnType<typeof getDocumentFormatsCapabilitySnapshot>;
  audio: ReturnType<typeof getAudioCapabilitySnapshot>;
  presentationReady: boolean;
} | null = null;

function presentationEngineReady(): boolean {
  try {
    const script = path.resolve(process.cwd(), 'scripts', 'presentation_engine.py');
    if (!existsSync(script)) return false;
    execFileSync(resolvePythonBin(), ['-c', 'import pptx, matplotlib, PIL'], { stdio: 'ignore', timeout: 5000, windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

function getCachedExternalProbes() {
  const now = Date.now();
  if (cachedProbes && now - cachedProbes.at < CAPABILITY_CACHE_TTL_MS) return cachedProbes;
  cachedProbes = {
    at: now,
    vid: getVideoEditingCapabilitySnapshot(),
    dvr: getDaVinciCapabilitySnapshot(),
    docs: getDocumentFormatsCapabilitySnapshot(),
    audio: getAudioCapabilitySnapshot(),
    presentationReady: presentationEngineReady(),
  };
  return cachedProbes;
}

function makeStates(partial: Partial<CapabilityStateFlags>, stopped: boolean): { capabilityState: CapabilityState; states: CapabilityStateFlags } {
  const states: CapabilityStateFlags = {
    available: Boolean(partial.available),
    configured: Boolean(partial.configured),
    authenticated: Boolean(partial.authenticated),
    connected: Boolean(partial.connected),
    tested: Boolean(partial.tested),
    ready: Boolean(partial.ready) && !stopped,
    unavailable: !partial.available,
    blocked: stopped,
  };
  const capabilityState: CapabilityState = stopped
    ? 'BLOCKED'
    : states.ready
      ? 'READY'
      : states.connected
        ? 'CONNECTED'
        : states.authenticated
          ? 'AUTHENTICATED'
          : states.configured
            ? 'CONFIGURED'
            : states.available
              ? 'AVAILABLE'
              : 'UNAVAILABLE';
  return { capabilityState, states };
}

export function buildSpecializationsSnapshot(currentOperation: string | null): ComputeriusSpecializationStatus[] {
  const stopped = killSwitch.isStopped();
  const deskConnected = deskMcpManager.isConnected();
  const deskInstalled = deskMcpManager.isInstalled();
  const nlm = getNotebookLmCapabilitySnapshot();
  const gem = getGeminiCapabilitySnapshot();
  const { vid, dvr, docs, audio, presentationReady } = getCachedExternalProbes();
  const terminalReady = new ComputerUseRepository(getDatabase()).getSettings().terminalEnabled;
  const op = (prefix: string) => (currentOperation && currentOperation.startsWith(prefix) ? currentOperation : null);
  const statusOf = (isReady: boolean, activeOp: string | null): ComputeriusSpecializationStatus['status'] =>
    stopped ? 'blocked' : activeOp ? 'working' : isReady ? 'ready' : 'unavailable';

  const docCaps = [
    'read', 'write', 'edit', 'search', 'csv_json_html_markdown',
    ...(docs.docxAvailable ? ['docx'] : []),
    ...(docs.pdfAvailable ? ['pdf'] : []),
    ...(docs.xlsxAvailable ? ['xlsx'] : []),
    'docx_pptx_validation',
  ];

  return [
    {
      id: 'coding',
      name: 'Coding & Development',
      available: true,
      status: statusOf(true, op('fs_') || op('shell_')),
      ...makeStates({ available: true, configured: true, connected: true, ready: true }, stopped),
      capabilities: ['project_files', 'code_read_edit', 'git_inspect', ...(terminalReady ? ['run_tests', 'build', 'debug_commands'] : [])],
      requiredPermissions: ['computer.files.read', 'computer.files.write', ...(terminalReady ? ['computer.terminal'] : [])],
      currentOperation: op('fs_') || op('shell_'),
      lastError: stopped ? 'Emergency Stop active' : null,
      detail: terminalReady
        ? 'Uses scoped Filesystem and Shell tools; command execution follows terminal permissions and safeguards.'
        : 'Project inspection and edits are available through Filesystem. Enable terminal setting to run tests and builds.',
    },
    {
      id: 'documents',
      name: 'Documents & Files',
      available: true,
      status: statusOf(true, op('fs_') || op('doc_')),
      ...makeStates({ available: true, configured: true, connected: true, ready: true }, stopped),
      capabilities: docCaps,
      requiredPermissions: ['computer.files.read', 'computer.files.write'],
      currentOperation: op('fs_') || op('doc_'),
      lastError: stopped ? 'Emergency Stop active' : null,
      detail: docs.detail,
    },
    {
      id: 'notebooklm',
      name: 'NotebookLM',
      available: nlm.available,
      status: statusOf(nlm.available, op('notebooklm_')),
      ...makeStates({ available: nlm.available, configured: nlm.available, connected: nlm.deskMcpConnected, ready: nlm.available }, stopped),
      capabilities: ['prepare_sources', 'verify_output', ...(nlm.deskMcpConnected ? ['open_notebook', 'study_guides', 'gui_upload'] : [])],
      requiredPermissions: ['computer.files.read', 'computer.windows'],
      currentOperation: op('notebooklm_'),
      lastError: stopped ? 'Emergency Stop active' : null,
      detail: nlm.detail,
    },
    {
      id: 'gemini',
      name: 'Gemini',
      available: gem.available,
      status: statusOf(gem.available, op('gemini_')),
      ...makeStates({ available: gem.available, configured: gem.apiKeyConfigured || gem.deskMcpConnected, authenticated: gem.apiKeyConfigured, connected: gem.apiKeyConfigured || gem.deskMcpConnected, ready: gem.available }, stopped),
      capabilities: [
        'inspect_session',
        ...(gem.apiKeyConfigured || gem.deskMcpConnected ? ['open_web'] : []),
        'verify_report',
        ...(gem.apiKeyConfigured ? ['api_multimodal_analysis', 'document_comparison'] : gem.deskMcpConnected ? ['browser_assisted_analysis'] : []),
      ],
      requiredPermissions: ['computer.observe', 'computer.files.read', 'computer.windows'],
      currentOperation: op('gemini_'),
      lastError: stopped ? 'Emergency Stop active' : null,
      detail: gem.detail,
    },
    {
      id: 'video-editing',
      name: 'Video Editing',
      available: vid.available,
      status: statusOf(vid.mediaToolsAvailable, op('video_')),
      ...makeStates({ available: vid.available, configured: vid.mediaToolsAvailable, connected: vid.mediaToolsAvailable, ready: vid.mediaToolsAvailable }, stopped),
      capabilities: vid.mediaToolsAvailable ? ['media_probe', 'edit_planning', 'black_frame_qa', 'preview_frames'] : ['edit_planning'],
      requiredPermissions: ['computer.files.read', 'computer.files.write'],
      currentOperation: op('video_'),
      lastError: stopped ? 'Emergency Stop active' : null,
      detail: vid.detail,
    },
    {
      id: 'davinci-resolve',
      name: 'DaVinci Resolve',
      parentId: 'video-editing',
      available: dvr.installed,
      status: statusOf(false, op('davinci_')),
      ...makeStates({ available: dvr.installed, configured: dvr.configured, connected: false, ready: false }, stopped),
      capabilities: dvr.installed ? ['environment_probe'] : [],
      requiredPermissions: ['computer.observe', 'computer.windows', 'computer.files.read', 'computer.files.write'],
      currentOperation: op('davinci_'),
      lastError: stopped ? 'Emergency Stop active' : !dvr.installed ? 'DaVinci Resolve not installed.' : !dvr.running ? 'DaVinci Resolve is not running.' : 'External Scripting live connection not established.',
      detail: dvr.detail,
    },
    {
      id: 'browser',
      name: 'Browser',
      available: true,
      status: statusOf(true, op('browser_')),
      ...makeStates({ available: true, configured: true, connected: true, ready: true }, stopped),
      capabilities: ['open_url', 'web_search', 'fetch_page_text', ...(deskConnected ? ['gui_navigation', 'session_interaction'] : [])],
      requiredPermissions: ['computer.observe', 'computer.windows'],
      currentOperation: op('browser_'),
      lastError: stopped ? 'Emergency Stop active' : null,
      detail: deskConnected
        ? 'Native SSRF-safe browser_open_url / browser_web_search + desk-mcp GUI control available.'
        : 'Native SSRF-safe browser_open_url / browser_web_search available; connect desk-mcp for interactive GUI control.',
    },
    {
      id: 'desktop-control',
      name: 'Desktop Control',
      available: deskInstalled,
      status: statusOf(deskConnected, op('computer_')),
      ...makeStates({ available: deskInstalled, configured: deskInstalled, connected: deskConnected, ready: deskConnected }, stopped),
      capabilities: deskConnected ? ['screenshots', 'mouse', 'keyboard', 'windows'] : [],
      requiredPermissions: ['computer.observe', 'computer.mouse', 'computer.keyboard', 'computer.windows'],
      currentOperation: op('computer_'),
      lastError: stopped ? 'Emergency Stop active' : deskMcpManager.getLastError(),
      detail: deskConnected ? 'desk-mcp connected.' : deskInstalled ? 'desk-mcp installed (start to connect).' : 'desk-mcp not installed.',
    },
    {
      id: 'filesystem',
      name: 'Filesystem',
      available: true,
      status: statusOf(true, op('fs_')),
      ...makeStates({ available: true, configured: true, connected: true, ready: true }, stopped),
      capabilities: ['read', 'write', 'edit', 'search', 'git_inspect'],
      requiredPermissions: ['computer.files.read', 'computer.files.write'],
      currentOperation: op('fs_'),
      lastError: stopped ? 'Emergency Stop active' : null,
      detail: 'Scoped to approved user directories.',
    },
    {
      id: 'presentation',
      name: 'Presentation',
      available: presentationReady,
      status: statusOf(presentationReady, op('presentation_')),
      ...makeStates({ available: presentationReady, configured: presentationReady, connected: presentationReady, ready: presentationReady }, stopped),
      capabilities: presentationReady ? ['create_pptx', 'inspect_ooxml', 'render_previews'] : [],
      requiredPermissions: ['computer.files.read', 'computer.files.write'],
      currentOperation: op('presentation_'),
      lastError: stopped ? 'Emergency Stop active' : null,
      detail: presentationReady
        ? 'Native 16:9 PPTX engine detected (Python, python-pptx, matplotlib, and Pillow).'
        : 'Presentation engine unavailable: Python script or required packages missing.',
    },
    {
      id: 'image-studio',
      name: 'Image Studio',
      available: false,
      status: statusOf(false, null),
      ...makeStates({ available: false }, stopped),
      capabilities: [],
      requiredPermissions: ['computer.files.read', 'computer.files.write'],
      currentOperation: null,
      lastError: stopped ? 'Emergency Stop active' : 'No image generation or editing engine is connected.',
      detail: 'NEXUS can inspect attached images and presentation previews, but no image generation/editing engine is registered.',
    },
    {
      id: 'audio-voice',
      name: 'Audio & Voice Studio',
      available: audio.available,
      status: statusOf(audio.available, op('audio_')),
      ...makeStates({ available: audio.available, configured: audio.ttsAvailable, connected: audio.ttsAvailable, ready: audio.ttsAvailable }, stopped),
      capabilities: audio.capabilities,
      requiredPermissions: ['computer.files.write'],
      currentOperation: op('audio_'),
      lastError: stopped ? 'Emergency Stop active' : audio.available ? null : 'No audio generation, speech, or processing engine is connected.',
      detail: audio.detail,
    },
  ];
}
