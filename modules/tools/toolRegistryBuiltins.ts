import type { AgentRecord } from '../../shared/database/repositories/interfaces.ts';
import { computerUseService } from '../computer-use/computerUseService.ts';
import { deskMcpManager } from '../computer-use/deskMcpManager.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { hasAgentPermission } from '../computer-use/computerUsePermissions.ts';
import { ALL_COMPUTER_USE_PERMISSIONS, type ComputerUsePermission } from '../../shared/contracts/computerUseTypes.ts';
import { PRESENTATION_TOOLS } from '../presentations/presentationTools.ts';
import { BROWSER_WEB_SEARCH_TOOL } from '../browser/browserTools.ts';
import { GIT_SAFE_TOOLS } from '../computer-use/gitSafeService.ts';
import { LOCAL_FS_TOOLS } from '../computer-use/localFileService.ts';
import { LOCAL_SHELL_TOOLS } from '../computer-use/localShellService.ts';
import { CODE_RUNNER_TOOLS, detectInterpreters } from '../skills/codeRunner.ts';
import { COMPUTERIUS_SPECIALIZATION_TOOLS } from './computeriusSpecializations.ts';
import type { RegisteredTool } from './toolRegistry.ts';

const createPresentationSchema = PRESENTATION_TOOLS.find((tool) => tool.name === 'presentation_create')!.inputSchema;
const createPresentationRequired = createPresentationSchema.required as string[];

function checkComputerPermissions(agent: AgentRecord | null | undefined, perms: ComputerUsePermission[]): { permitted: boolean; missing: ComputerUsePermission[] } {
  if (!agent) return { permitted: false, missing: perms };
  const settings = computerUseService.getSettings();
  const missing = perms.filter((permission) => !hasAgentPermission(agent, permission, settings));
  return { permitted: missing.length === 0, missing };
}
export const BUILTIN_TOOLS: RegisteredTool[] = [
  ...COMPUTERIUS_SPECIALIZATION_TOOLS,
  {
    id: 'presentation',
    name: 'Native Presentation Tool',
    description:
      'Independent presentation design engine creating 16:9 PowerPoint (.pptx) decks with 12 distinct layouts, cohesive themes, high-DPI charts/infographics, subtle transitions/animations, structural inspection, and PNG preview Visual QA — without requiring desk-mcp or opening PowerPoint manually.',
    capabilities: [
      'create_presentation',
      'slide_layout_design',
      'theme_and_typography',
      'charts_and_infographics',
      'transitions_and_animations',
      'ooxml_inspection',
      'visual_qa_previews',
    ],
    supportedTaskTypes: ['create_presentation', 'design_slides', 'generate_pitch_deck', 'verify_pptx'],
    requiredParams: createPresentationRequired,
    inputSchema: createPresentationSchema,
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        outputPath: { type: 'string' },
        slideCount: { type: 'number' },
        verified: { type: 'boolean' },
        effectsSaved: { type: 'object' },
      },
    },
    requiredPermissions: ['computer.files.write', 'computer.files.read'],
    limitations: [
      'Designed for creating new .pptx presentations; use computer_use to interactively edit an already-open slide inside PowerPoint GUI.',
      'Native PNG preview export and COM transitions require Windows with Microsoft PowerPoint installed.',
    ],
    verificationMethod: 'presentation_inspect (OOXML + geometry + saved transitions/animations) + presentation_render_previews (PNG visual QA)',
    priority: 10,
    native: true,
    actionTools: PRESENTATION_TOOLS.map((t) => t.name),
    checkAvailability: ({ agent }) => {
      if (killSwitch.isStopped()) {
        return { available: false, permitted: false, reason: 'Emergency Stop is active.' };
      }
      const perm = checkComputerPermissions(agent, ['computer.files.write']);
      if (!perm.permitted) {
        return {
          available: true,
          permitted: false,
          reason: `Missing permission(s): ${perm.missing.join(', ')}.`,
        };
      }
      return { available: true, permitted: true };
    },
  },
  {
    id: 'document',
    name: 'Document Tool',
    description:
      'Creates and edits structured text documents and reports (.md, .txt, .html, .json, .csv) directly via approved filesystem paths and verifies OOXML .docx documents created via Word.',
    capabilities: ['create_document', 'write_report', 'edit_document', 'verify_docx', 'verify_pdf_or_file'],
    supportedTaskTypes: ['create_document', 'write_report', 'draft_markdown', 'export_html_report'],
    requiredParams: ['path', 'content'],
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['path', 'content'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        path: { type: 'string' },
        verified: { type: 'boolean' },
      },
    },
    requiredPermissions: ['computer.files.write', 'computer.files.read'],
    limitations: [
      'Never writes raw plain text with a .docx extension. For native binary .docx formatting via Microsoft Word, pair with computer_use or script generation and verify via OOXML.',
      'For PDF output, generate clean HTML/document first and convert using an available tool/script, then verify the output file exists.',
    ],
    verificationMethod: 'File existence and non-zero byte size; OOXML ZIP verification for .docx/.xlsx/.pptx only; %PDF- header, page count, and extracted text check for .pdf.',
    priority: 15,
    native: true,
    actionTools: ['doc_create', 'doc_read', 'doc_edit', 'fs_write_file', 'fs_edit_file', 'fs_read_file'],
    checkAvailability: ({ agent }) => {
      if (killSwitch.isStopped()) {
        return { available: false, permitted: false, reason: 'Emergency Stop is active.' };
      }
      const perm = checkComputerPermissions(agent, ['computer.files.write']);
      if (!perm.permitted) {
        return { available: true, permitted: false, reason: `Missing permission(s): ${perm.missing.join(', ')}.` };
      }
      return { available: true, permitted: true };
    },
  },
  {
    id: 'filesystem',
    name: 'Local Filesystem Tool',
    description:
      'Safe direct file and Git operations scoped to approved user directories (list, read, write, edit, search, copy, move, mkdir, delete, git status/diff/log).',
    capabilities: ['list_files', 'read_files', 'write_files', 'edit_files', 'search_files', 'manage_dirs', 'git_inspect'],
    supportedTaskTypes: ['file_management', 'save_output', 'inspect_repo', 'code_edit'],
    requiredParams: ['path'],
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    outputSchema: { type: 'object', properties: { ok: { type: 'boolean' }, text: { type: 'string' }, verified: { type: 'boolean' } } },
    requiredPermissions: ['computer.files.read'],
    limitations: ['Blocked on protected OS directories, NEXUS secrets, UNC paths, and ADS streams.'],
    verificationMethod: 'Post-write existence/size check and read-back verification.',
    priority: 20,
    native: true,
    actionTools: [...LOCAL_FS_TOOLS.map((t) => t.name), ...GIT_SAFE_TOOLS.map((t) => t.name)],
    checkAvailability: ({ agent }) => {
      if (killSwitch.isStopped()) {
        return { available: false, permitted: false, reason: 'Emergency Stop is active.' };
      }
      const perm = checkComputerPermissions(agent, ['computer.files.read']);
      if (!perm.permitted) {
        return { available: true, permitted: false, reason: `Missing permission(s): ${perm.missing.join(', ')}.` };
      }
      return { available: true, permitted: true };
    },
  },
  {
    id: 'terminal',
    name: 'Local Terminal Tool',
    description: 'Scoped PowerShell command execution (`shell_exec`) with sanitized environment and security guardrails.',
    capabilities: ['run_command', 'run_script', 'build_and_test', 'convert_files'],
    supportedTaskTypes: ['execute_command', 'run_tests', 'run_script'],
    requiredParams: ['command'],
    inputSchema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
    outputSchema: { type: 'object', properties: { ok: { type: 'boolean' }, text: { type: 'string' } } },
    requiredPermissions: ['computer.terminal'],
    limitations: ['Requires terminalEnabled in Computer Use settings. Blocks destructive/privilege-escalation commands.'],
    verificationMethod: 'Exit code check and stdout/output artifact verification.',
    priority: 30,
    native: true,
    actionTools: LOCAL_SHELL_TOOLS.map((t) => t.name),
    checkAvailability: ({ agent }) => {
      if (killSwitch.isStopped()) {
        return { available: false, permitted: false, reason: 'Emergency Stop is active.' };
      }
      const settings = computerUseService.getSettings();
      if (!settings.terminalEnabled) {
        return { available: false, permitted: false, reason: 'Terminal execution is disabled in settings.' };
      }
      const perm = checkComputerPermissions(agent, ['computer.terminal']);
      if (!perm.permitted) {
        return { available: true, permitted: false, reason: `Missing permission(s): ${perm.missing.join(', ')}.` };
      }
      return { available: true, permitted: true };
    },
  },
  {
    id: 'computer_use',
    name: 'Computer Use (desk-mcp)',
    description:
      'Desktop GUI automation via desk-mcp (screenshots, mouse, keyboard, window focus, launching/closing apps) with per-task app lifecycle management and automatic return to NEXUS.',
    capabilities: ['gui_control', 'mouse_keyboard', 'screen_observation', 'app_interaction', 'edit_open_window'],
    supportedTaskTypes: ['interact_with_gui_app', 'modify_existing_open_slide', 'desktop_automation'],
    requiredParams: [],
    inputSchema: { type: 'object', properties: { toolName: { type: 'string' }, args: { type: 'object' } } },
    outputSchema: { type: 'object', properties: { ok: { type: 'boolean' }, status: { type: 'string' }, verified: { type: 'boolean' } } },
    requiredPermissions: ['computer.observe'],
    limitations: [
      'Avoid for routine document/presentation creation when dedicated native tools exist.',
      'Never bypasses Windows UAC, login screens, or Emergency Stop.',
    ],
    verificationMethod: 'Post-action screenshot/OCR/UI tree check plus AppLifecycleManager post-close verification.',
    priority: 90,
    native: false,
    actionTools: deskMcpManager.getDiscoveredTools().map((t) => t.name),
    checkAvailability: ({ agent }) => {
      if (killSwitch.isStopped()) {
        return { available: false, permitted: false, reason: 'Emergency Stop is active.' };
      }
      const installed = deskMcpManager.isInstalled();
      if (!installed) {
        return { available: false, permitted: false, reason: 'desk-mcp is not installed.' };
      }
      const settings = computerUseService.getSettings();
      const hasAny = agent ? ALL_COMPUTER_USE_PERMISSIONS.some((p) => hasAgentPermission(agent, p, settings)) : false;
      if (!hasAny) {
        return { available: true, permitted: false, reason: 'Agent has no Computer Use permissions.' };
      }
      return { available: true, permitted: true };
    },
  },
  {
    id: 'research',
    name: 'Research Tool',
    description:
      'Runs live Bing web search (`browser_web_search`) with bounded page retrieval and fetches public URLs safely (`browser_open_url`), preserving source URLs and separating snippets from fetched page text.',
    capabilities: ['information_gathering', 'live_web_search', 'fetch_public_url', 'fact_synthesis', 'topic_research'],
    supportedTaskTypes: ['research_topic', 'summarize_sources', 'verify_facts'],
    requiredParams: BROWSER_WEB_SEARCH_TOOL.inputSchema.required as string[],
    inputSchema: BROWSER_WEB_SEARCH_TOOL.inputSchema,
    outputSchema: { type: 'object', properties: { summary: { type: 'string' }, liveWebAvailable: { type: 'boolean' } } },
    requiredPermissions: [],
    limitations: ['Search snippets are leads, not proof; use retrieved page text from browser_open_url or browser_web_search.'],
    verificationMethod: 'Source URLs + HTTP status + extracted page text vs snippet labeling.',
    priority: 25,
    native: true,
    actionTools: ['browser_web_search', 'browser_open_url'],
    checkAvailability: () => ({ available: true, permitted: true }),
  },
  {
    id: 'memory',
    name: 'Agent Memory Tool',
    description: 'Reads durable shared and private agent memory relevant to the current request.',
    capabilities: ['read_memory', 'recall_context'],
    supportedTaskTypes: ['recall_memory', 'use_user_preferences'],
    requiredParams: [],
    inputSchema: { type: 'object', properties: {} },
    outputSchema: { type: 'object', properties: { entriesCount: { type: 'number' } } },
    requiredPermissions: ['readMemory'],
    limitations: ['Read-only context injection during routing.'],
    verificationMethod: 'Memory entry count and character budget reported.',
    priority: 40,
    native: true,
    checkAvailability: () => ({ available: true, permitted: true }),
  },
  {
    id: 'files',
    name: 'Attachments Tool',
    description: 'Inspects files and images attached directly to the user message.',
    capabilities: ['analyze_attachments', 'inspect_images'],
    supportedTaskTypes: ['analyze_attached_files'],
    requiredParams: ['attachments'],
    inputSchema: { type: 'object', properties: { attachments: { type: 'array' } } },
    outputSchema: { type: 'object', properties: { count: { type: 'number' } } },
    requiredPermissions: [],
    limitations: ['Requires at least one attached file in the message.'],
    verificationMethod: 'Attachment metadata count and mime validation.',
    priority: 12,
    native: true,
    checkAvailability: ({ hasAttachments }) =>
      hasAttachments
        ? { available: true, permitted: true }
        : { available: false, permitted: true, reason: 'No files attached to this message.' },
  },
  {
    id: 'system_info',
    name: 'System Info Tool',
    description: 'Reports NEXUS runtime status, Node version, DB schema version, cooldowns, and task worker state.',
    capabilities: ['system_diagnostics', 'runtime_status'],
    supportedTaskTypes: ['diagnostics', 'health_check'],
    requiredParams: [],
    inputSchema: { type: 'object', properties: {} },
    outputSchema: { type: 'object', properties: { status: { type: 'string' } } },
    requiredPermissions: [],
    limitations: ['Read-only diagnostics.'],
    verificationMethod: 'Live snapshot read from DB and worker state.',
    priority: 50,
    native: true,
    checkAvailability: () => ({ available: true, permitted: true }),
  },
  {
    id: 'code_runner',
    name: 'Code Execution Runner',
    description:
      'Executes Python and JavaScript/Node.js code inside an ephemeral isolated temp workspace with sanitized env, timeout, process-tree termination, path-traversal blocking, and static safety checks.',
    capabilities: ['run_python', 'run_javascript', 'code_review', 'verify_output'],
    supportedTaskTypes: ['execute_code', 'run_script', 'analyze_code', 'review_code'],
    requiredParams: ['language', 'code'],
    inputSchema: CODE_RUNNER_TOOLS.find((t) => t.name === 'code_run')!.inputSchema,
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        stdout: { type: 'string' },
        stderr: { type: 'string' },
        exitCode: { type: ['number', 'null'] },
        durationMs: { type: 'number' },
      },
    },
    requiredPermissions: ['computer.terminal'],
    limitations: [
      'Requires terminalEnabled in Computer Use settings and Emergency Stop inactive.',
      'Node.js uses runtime --permission filesystem containment; Python uses -I isolated mode (not an OS syscall sandbox).',
      'Network modules are blocked by static guard unless allowNetwork=true is explicitly passed.',
    ],
    verificationMethod: 'Exit code, stdout/stderr, durationMs, and workspace outputFiles verification.',
    priority: 28,
    native: true,
    actionTools: CODE_RUNNER_TOOLS.map((t) => t.name),
    checkAvailability: ({ agent }) => {
      if (killSwitch.isStopped()) {
        return { available: false, permitted: false, reason: 'Emergency Stop is active.' };
      }
      const settings = computerUseService.getSettings();
      if (!settings.terminalEnabled) {
        return { available: false, permitted: false, reason: 'Terminal/code execution is disabled in settings.' };
      }
      const interp = detectInterpreters();
      if (!interp.python.available && !interp.javascript.available) {
        return { available: false, permitted: false, reason: 'Neither Python nor Node.js interpreter was detected.' };
      }
      const perm = checkComputerPermissions(agent, ['computer.terminal']);
      if (!perm.permitted) {
        return { available: true, permitted: false, reason: `Missing permission(s): ${perm.missing.join(', ')}.` };
      }
      return { available: true, permitted: true };
    },
  },
  {
    id: 'code_symbols',
    name: 'Code Symbol Search',
    description:
      'Wyszukuje definicje funkcji, klas i symboli w kodzie obszaru roboczego bez odczytywania całych plików.',
    capabilities: ['code_search_symbols', 'index_symbols', 'locate_definitions'],
    supportedTaskTypes: ['code_search_symbols', 'analyze_code', 'review_code'],
    requiredParams: ['query'],
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Symbol name or substring to search for.' },
        workspaceDir: { type: 'string', description: 'Optional workspace directory to index.' },
      },
      required: ['query'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        results: { type: 'array' },
      },
    },
    requiredPermissions: ['computer.files.read'],
    limitations: ['Ignores node_modules, .git, dist, build, data, coverage, and .nexus.'],
    verificationMethod: 'Returns matching symbol names, kinds, file paths, and line numbers.',
    priority: 22,
    native: true,
    actionTools: ['code_search_symbols'],
    checkAvailability: ({ agent }) => {
      if (killSwitch.isStopped()) {
        return { available: false, permitted: false, reason: 'Emergency Stop is active.' };
      }
      const perm = checkComputerPermissions(agent, ['computer.files.read']);
      if (!perm.permitted) {
        return { available: true, permitted: false, reason: `Missing permission(s): ${perm.missing.join(', ')}.` };
      }
      return { available: true, permitted: true };
    },
  },
];

