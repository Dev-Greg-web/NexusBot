import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { BROWSER_TOOLS } from '../browser/browserTools.ts';
import { computerUseService } from '../computer-use/computerUseService.ts';
import { hasAgentPermission } from '../computer-use/computerUsePermissions.ts';
import type { ComputerUsePermission } from '../../shared/contracts/computerUseTypes.ts';
import { deskMcpManager } from '../computer-use/deskMcpManager.ts';
import { getGeminiCapabilitySnapshot } from '../integrations/gemini/geminiService.ts';
import { GEMINI_TOOLS } from '../integrations/gemini/geminiTools.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { getNotebookLmCapabilitySnapshot } from '../integrations/notebooklm/notebooklmService.ts';
import { NOTEBOOKLM_TOOLS } from '../integrations/notebooklm/notebooklmTools.ts';
import { getDaVinciCapabilitySnapshot, getVideoEditingCapabilitySnapshot } from '../media/video/videoEditingService.ts';
import { VIDEO_EDITING_TOOLS } from '../media/video/videoEditingTools.ts';
import type { RegisteredTool } from './toolRegistry.ts';

function checkPerms(agent: AgentRecord | null | undefined, perms: ComputerUsePermission[]) {
  if (!agent) return { permitted: false, missing: perms };
  const settings = computerUseService.getSettings();
  const missing = perms.filter((p) => !hasAgentPermission(agent, p, settings));
  return { permitted: missing.length === 0, missing };
}

function gate(agent: AgentRecord | null | undefined, available: boolean, reasonIfUnavailable: string, perms: ComputerUsePermission[]) {
  if (killSwitch.isStopped()) return { available: false, permitted: false, reason: 'Emergency Stop is active.' };
  if (!available) return { available: false, permitted: false, reason: reasonIfUnavailable };
  const perm = checkPerms(agent, perms);
  if (!perm.permitted) return { available: true, permitted: false, reason: `Missing permission(s): ${perm.missing.join(', ')}.` };
  return { available: true, permitted: true };
}

export const COMPUTERIUS_SPECIALIZATION_TOOLS: RegisteredTool[] = [
  {
    id: 'notebooklm',
    name: 'NotebookLM Module',
    description: 'Validates PDF/TXT/MD/DOCX/audio source files, opens Google NotebookLM for authenticated browser workflows, and verifies saved study guides/notes.',
    capabilities: ['notebooklm_sources', 'notebooklm_open', 'notebooklm_study_guide', 'notebooklm_verify'],
    supportedTaskTypes: ['notebooklm_research', 'study_guide', 'source_analysis'],
    requiredParams: ['paths'],
    inputSchema: NOTEBOOKLM_TOOLS[0].inputSchema,
    outputSchema: { type: 'object', properties: { ok: { type: 'boolean' }, verified: { type: 'boolean' } } },
    requiredPermissions: ['computer.files.read', 'computer.windows'],
    limitations: [
      'No public consumer NotebookLM REST API; browser-assisted actions require an authenticated Google session and desk-mcp.',
      'Audio Overview is only available if enabled on the user account.',
    ],
    verificationMethod: 'notebooklm_prepare_sources + confirmed UI import + notebooklm_verify_output',
    priority: 18,
    native: true,
    actionTools: NOTEBOOKLM_TOOLS.map((t) => t.name),
    checkAvailability: ({ agent }) => {
      const snap = getNotebookLmCapabilitySnapshot();
      return gate(agent, snap.available, snap.detail, ['computer.files.read']);
    },
  },
  {
    id: 'gemini',
    name: 'Gemini Module',
    description: 'Inspects Gemini API/web session readiness, analyzes documents/images/code via official Gemini API (or opens gemini.google.com when no key is configured), and verifies saved reports.',
    capabilities: ['gemini_analyze_files', 'gemini_compare_documents', 'gemini_open_web', 'gemini_verify_report'],
    supportedTaskTypes: ['gemini_analysis', 'compare_documents', 'multimodal_review'],
    requiredParams: ['filePaths', 'prompt'],
    inputSchema: GEMINI_TOOLS[2].inputSchema,
    outputSchema: { type: 'object', properties: { ok: { type: 'boolean' }, verified: { type: 'boolean' } } },
    requiredPermissions: ['computer.observe', 'computer.files.read'],
    limitations: ['Direct API analysis requires a configured Gemini API key in Settings; web workflow requires manual Google sign-in.'],
    verificationMethod: 'gemini_inspect_session + API/UI response verification + gemini_verify_report',
    priority: 16,
    native: true,
    actionTools: GEMINI_TOOLS.map((t) => t.name),
    checkAvailability: ({ agent }) => {
      const snap = getGeminiCapabilitySnapshot();
      return gate(agent, snap.available, snap.detail, ['computer.observe', 'computer.files.read']);
    },
  },
  {
    id: 'video_editing',
    name: 'Video Editing Module',
    description: 'Probes real media clips with ffprobe, validates structured edit plans, and performs mandatory post-export QA (playability, duration, audio, black frames, PNG preview frames).',
    capabilities: ['probe_media', 'plan_edit', 'verify_video_export', 'extract_preview_frames'],
    supportedTaskTypes: ['video_editing', 'edit_plan', 'video_qa'],
    requiredParams: ['filePaths'],
    inputSchema: VIDEO_EDITING_TOOLS[0].inputSchema,
    outputSchema: { type: 'object', properties: { ok: { type: 'boolean' }, verified: { type: 'boolean' } } },
    requiredPermissions: ['computer.files.read', 'computer.files.write'],
    limitations: ['Media probing and black-frame QA require ffmpeg and ffprobe on PATH.'],
    verificationMethod: 'video_verify_export (ffprobe + blackdetect + preview PNG frames)',
    priority: 19,
    native: true,
    actionTools: ['video_probe_media', 'video_plan_edit', 'video_verify_export'],
    checkAvailability: ({ agent }) => {
      const snap = getVideoEditingCapabilitySnapshot();
      return gate(agent, snap.available, snap.detail, ['computer.files.read']);
    },
  },
  {
    id: 'davinci_resolve',
    name: 'DaVinci Resolve Module',
    description: 'Controls DaVinci Resolve via the official Python Scripting API for project management, media import, timeline assembly, markers, and rendering with Emergency Stop support.',
    capabilities: ['resolve_project', 'resolve_import', 'resolve_timeline', 'resolve_markers', 'resolve_render'],
    supportedTaskTypes: ['davinci_resolve', 'video_render', 'timeline_assembly'],
    requiredParams: ['action'],
    inputSchema: VIDEO_EDITING_TOOLS[3].inputSchema,
    outputSchema: { type: 'object', properties: { ok: { type: 'boolean' }, verified: { type: 'boolean' } } },
    requiredPermissions: ['computer.observe', 'computer.windows', 'computer.files.read', 'computer.files.write'],
    limitations: ['Requires DaVinci Resolve installed with External Scripting enabled in Preferences.'],
    verificationMethod: 'davinci_probe_environment + video_verify_export',
    priority: 19,
    native: true,
    actionTools: VIDEO_EDITING_TOOLS.filter((t) => t.name.startsWith('davinci_')).map((t) => t.name),
    checkAvailability: ({ agent }) => {
      const snap = getDaVinciCapabilitySnapshot();
      return gate(agent, snap.available && snap.configured, snap.detail, ['computer.observe', 'computer.windows']);
    },
  },
  {
    id: 'browser',
    name: 'Browser Module',
    description: 'Fetches public HTTP/HTTPS URLs safely (SSRF-protected) via browser_open_url and performs live web search with page retrieval via browser_web_search.',
    capabilities: ['open_url', 'web_search', 'fetch_page_text', 'web_workflow'],
    supportedTaskTypes: ['open_web_app', 'browser_workflow', 'fetch_url', 'web_search'],
    requiredParams: ['url'],
    inputSchema: BROWSER_TOOLS[0].inputSchema,
    outputSchema: { type: 'object', properties: { ok: { type: 'boolean' }, verified: { type: 'boolean' } } },
    requiredPermissions: ['computer.observe'],
    limitations: ['Blocks localhost, private IPs, and non-HTTP schemes (SSRF protection). Interactive clicks require desk-mcp connected; never bypasses logins or CAPTCHAs.'],
    verificationMethod: 'HTTP status code + final URL + extracted page text (snippets are not treated as full page content).',
    priority: 60,
    native: true,
    actionTools: [
      ...BROWSER_TOOLS.map((t) => t.name),
      ...(deskMcpManager.isConnected() ? ['computer_launch', 'computer_screenshot'] : []),
    ],
    checkAvailability: ({ agent }) => gate(agent, true, '', ['computer.observe']),
  },
];
