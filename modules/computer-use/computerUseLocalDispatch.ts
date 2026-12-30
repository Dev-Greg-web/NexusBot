import { appLifecycleManager } from './appLifecycleManager.ts';
import { AUDIO_TOOLS } from '../media/audio/audioTools.ts';
import { executeAudioTool } from '../media/audio/audioService.ts';
import { BROWSER_TOOLS } from '../browser/browserTools.ts';
import { executeBrowserTool } from '../browser/browserService.ts';
import { normalizeComputerBatchArgs, normalizeComputerKeyArgs, normalizeComputerTypeArgs } from './computerKeyboardContract.ts';
import type { ComputerToolResult, ComputerUseSettings, NormalizedComputerTool } from '../../shared/contracts/computerUseTypes.ts';
import { DOCUMENT_TOOLS } from '../documents/documentTools.ts';
import { executeDocumentTool } from '../documents/documentService.ts';
import { executeGeminiTool } from '../integrations/gemini/geminiService.ts';
import { GEMINI_TOOLS } from '../integrations/gemini/geminiTools.ts';
import { executeGitSafeTool, GIT_SAFE_TOOLS } from './gitSafeService.ts';
import { executeLocalFsTool, LOCAL_FS_TOOLS } from './localFileService.ts';
import { executeLocalShellTool, LOCAL_SHELL_TOOLS } from './localShellService.ts';
import { executeNotebookLmTool } from '../integrations/notebooklm/notebooklmService.ts';
import { NOTEBOOKLM_TOOLS } from '../integrations/notebooklm/notebooklmTools.ts';
import { normalizePresentationArgs } from '../presentations/presentationNormalizer.ts';
import { beginPresentationCreateAttempt, executePresentationTool } from '../presentations/presentationService.ts';
import { PRESENTATION_TOOLS } from '../presentations/presentationTools.ts';
import { CODE_RUNNER_TOOLS, executeCodeRunnerTool } from '../skills/codeRunner.ts';
import { normalizeSchemaEnumCase } from './toolArgsParser.ts';
import { validateToolArgs } from './toolSchemaValidator.ts';
import { executeVideoEditingTool } from '../media/video/videoEditingService.ts';
import { VIDEO_EDITING_TOOLS } from '../media/video/videoEditingTools.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { connectorManager } from '../connectors/connectorManager.ts';
import { executeLearningTool, LEARNING_TOOLS } from '../learning/learningTools.ts';
import { executeOsAppControlTool, OS_APP_CONTROL_TOOLS } from './osAppControlService.ts';
import { executeUiaTool, UIA_TOOLS } from './windowsUiaService.ts';
import { executeUniversalInputTool, UNIVERSAL_INPUT_TOOLS } from './universalInputService.ts';
import { registerHtmlFileInVault } from '../media/vault/htmlVaultRegister.ts';

export function getLocalNonShellTools(): NormalizedComputerTool[] {
  return [
    ...LOCAL_FS_TOOLS,
    ...DOCUMENT_TOOLS,
    ...BROWSER_TOOLS,
    ...AUDIO_TOOLS,
    ...GIT_SAFE_TOOLS,
    ...PRESENTATION_TOOLS,
    ...NOTEBOOKLM_TOOLS,
    ...GEMINI_TOOLS,
    ...VIDEO_EDITING_TOOLS,
    ...LEARNING_TOOLS,
    ...OS_APP_CONTROL_TOOLS,
    ...UIA_TOOLS,
    ...UNIVERSAL_INPUT_TOOLS,
  ];
}

export function getLocalShellTools(settings: ComputerUseSettings): NormalizedComputerTool[] {
  return settings.terminalEnabled ? [...LOCAL_SHELL_TOOLS, ...CODE_RUNNER_TOOLS] : [CODE_RUNNER_TOOLS[0]];
}

export function validateAndNormalizeToolArgs(
  tool: NormalizedComputerTool,
  rawArgs: Record<string, unknown>,
  taskId?: string,
): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
  let args = rawArgs;
  if (tool.name === 'presentation_create') {
    beginPresentationCreateAttempt(taskId);
    args = normalizePresentationArgs(args).args;
  }
  if (tool.name === 'computer_browser_start') {
    args = normalizeSchemaEnumCase(args, tool.inputSchema, 'browser');
  }
  if (tool.source === 'desk_mcp' || tool.source === 'local_fs') {
    const validation = validateToolArgs(tool.inputSchema, args);
    if (!validation.valid) {
      const presHint = tool.name === 'presentation_create'
        ? ' Required structure: { outputPath: string, applyEffects: boolean, spec: { title: string, plan: { topic: string, coreThesis: string, slideOutline?: [{ slideNumber, layout, purpose, keyMessage }] }, slides: [{ layout, title, ... }] } }. Put slide titles & content inside spec.slides[], NEVER put "title" inside spec.plan.slideOutline[].'
        : '';
      return {
        ok: false,
        error:
          `Schema validation failed for "${tool.name}": ${validation.errors.join(' ')} ` +
          `Expected schema: ${validation.schemaHint || '(object)'}.${presHint} Fix the arguments and retry.`,
      };
    }
  }
  if (tool.name === 'computer_key' || tool.name === 'computer_type' || tool.name === 'computer_batch') {
    const normalized = tool.name === 'computer_key'
      ? normalizeComputerKeyArgs(args)
      : tool.name === 'computer_type'
        ? normalizeComputerTypeArgs(args)
        : normalizeComputerBatchArgs(args);
    if (!normalized.ok) return { ok: false, error: normalized.error };
    args = normalized.args;
  }
  return { ok: true, args };
}

export async function dispatchLocalTool(params: {
  tool: NormalizedComputerTool;
  args: Record<string, unknown>;
  settings: ComputerUseSettings;
  taskId?: string;
  signal: AbortSignal;
}): Promise<ComputerToolResult> {
  const { tool, args, settings, taskId, signal } = params;
  const fsCtx = { approvedDirs: settings.approvedDirs, allowAllUserDirs: settings.allowAllUserDirs };
  const asyncCtx = { ...fsCtx, taskId, signal };

  if (tool.name.startsWith('mcp_') || tool.name.startsWith('api_')) {
    const started = Date.now();
    const res = await connectorManager.callConnectorTool(getDatabase(), tool.name, args);
    return {
      toolName: tool.name,
      source: 'desk_mcp',
      ok: res.ok,
      status: res.ok ? 'executed' : 'error',
      text: res.ok ? res.text : '',
      error: res.ok ? undefined : res.error,
      verified: false,
      durationMs: Date.now() - started,
    };
  }
  if (tool.source === 'local_fs' && tool.name.startsWith('learning_')) {
    return executeLearningTool(tool.name, args);
  }
  if (tool.source === 'local_fs' && tool.name.startsWith('os_')) {
    return executeOsAppControlTool(tool.name, args);
  }
  if (tool.source === 'local_fs' && tool.name.startsWith('uia_')) {
    return executeUiaTool(tool.name, args);
  }
  if (tool.source === 'local_fs' && tool.name.startsWith('input_')) {
    return executeUniversalInputTool(tool.name, args, signal);
  }
  if (tool.source === 'local_fs' && tool.name.startsWith('git_')) {
    return executeGitSafeTool(tool.name, args, fsCtx);
  }
  if (tool.source === 'local_fs' && tool.name.startsWith('notebooklm_')) {
    return executeNotebookLmTool(tool.name, args, asyncCtx);
  }
  if (tool.source === 'local_fs' && tool.name.startsWith('gemini_')) {
    return executeGeminiTool(tool.name, args, asyncCtx);
  }
  if (tool.source === 'local_fs' && (tool.name.startsWith('video_') || tool.name.startsWith('davinci_'))) {
    return executeVideoEditingTool(tool.name, args, asyncCtx);
  }
  if (tool.source === 'local_fs' && tool.name.startsWith('doc_')) {
    const result = await executeDocumentTool(tool.name, args, { ...fsCtx, signal });
    if (result.ok && tool.name === 'doc_create' && typeof args.path === 'string' && taskId) {
      appLifecycleManager.registerExpectedOutputFile(taskId, args.path);
    }
    return result;
  }
  if (tool.source === 'local_fs' && tool.name.startsWith('browser_')) {
    return tool.name === 'browser_open_url' || tool.name === 'browser_web_search'
      ? executeBrowserTool(tool.name, args)
      : executeBrowserTool(tool.name, args, { taskId });
  }
  if (tool.source === 'local_fs' && tool.name.startsWith('audio_')) {
    const result = await executeAudioTool(tool.name, args, { ...fsCtx, signal });
    if (result.ok && typeof args.outputPath === 'string' && taskId) {
      appLifecycleManager.registerExpectedOutputFile(taskId, args.outputPath);
    }
    return result;
  }
  if (tool.source === 'local_fs' && tool.name.startsWith('presentation_')) {
    const result = await executePresentationTool(tool.name, args, settings.approvedDirs, {
      allowAllUserDirs: settings.allowAllUserDirs,
      taskId,
    });
    if (result.ok && tool.name === 'presentation_create' && typeof args.outputPath === 'string' && taskId) {
      appLifecycleManager.registerExpectedOutputFile(taskId, args.outputPath);
    }
    return result;
  }
  if (tool.source === 'local_fs') {
    const result = executeLocalFsTool(tool.name, args, settings.approvedDirs, {
      allowAllUserDirs: settings.allowAllUserDirs,
    });
    if (result.ok && tool.name === 'fs_write_file' && typeof args.path === 'string') {
      if (taskId) appLifecycleManager.registerExpectedOutputFile(taskId, args.path);
      if (/\.html?$/i.test(args.path)) {
        const mediaAssetId = await registerHtmlFileInVault(args.path);
        if (mediaAssetId && result.raw && typeof result.raw === 'object') {
          (result.raw as Record<string, unknown>).mediaAssetId = mediaAssetId;
        }
      }
    }
    return result;
  }
  if (tool.source === 'local_shell' && tool.name.startsWith('code_')) {
    return executeCodeRunnerTool(tool.name, args, signal);
  }
  return executeLocalShellTool(tool.name, args, { ...fsCtx, signal });
}
