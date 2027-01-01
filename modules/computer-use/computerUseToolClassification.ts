import type { ComputerToolSource, ComputerUsePermission } from '../../shared/contracts/computerUseTypes.ts';

export interface ToolClassification {
  requiredPermission: ComputerUsePermission;
  mutating: boolean;
  sensitive: boolean;
}

export const LOCAL_FS_CLASSIFICATION: Record<string, ToolClassification> = {
  fs_list_dir: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  fs_read_file: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  fs_search: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  fs_patch_preview: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  fs_write_file: { requiredPermission: 'computer.files.write', mutating: true, sensitive: false },
  fs_edit_file: { requiredPermission: 'computer.files.write', mutating: true, sensitive: false },
  fs_copy: { requiredPermission: 'computer.files.write', mutating: true, sensitive: false },
  fs_move: { requiredPermission: 'computer.files.write', mutating: true, sensitive: false },
  fs_mkdir: { requiredPermission: 'computer.files.write', mutating: true, sensitive: false },
  fs_delete: { requiredPermission: 'computer.files.delete', mutating: true, sensitive: true },
  git_status: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  git_diff: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  git_log: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  git_branch: { requiredPermission: 'computer.files.write', mutating: true, sensitive: false },
  git_commit: { requiredPermission: 'computer.files.write', mutating: true, sensitive: true },
  doc_read: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  doc_create: { requiredPermission: 'computer.files.write', mutating: true, sensitive: false },
  doc_edit: { requiredPermission: 'computer.files.write', mutating: true, sensitive: false },
  browser_open_url: { requiredPermission: 'computer.observe', mutating: false, sensitive: false },
  browser_web_search: { requiredPermission: 'computer.observe', mutating: false, sensitive: false },
  browser_session_status: { requiredPermission: 'computer.observe', mutating: false, sensitive: false },
  browser_tabs: { requiredPermission: 'computer.observe', mutating: false, sensitive: false },
  browser_navigate: { requiredPermission: 'computer.windows', mutating: true, sensitive: false },
  browser_read_dom: { requiredPermission: 'computer.observe', mutating: false, sensitive: false },
  browser_click_selector: { requiredPermission: 'computer.mouse', mutating: true, sensitive: false },
  browser_type_selector: { requiredPermission: 'computer.keyboard', mutating: true, sensitive: false },
  browser_wait_for: { requiredPermission: 'computer.observe', mutating: false, sensitive: false },
  browser_close_tab: { requiredPermission: 'computer.windows', mutating: true, sensitive: false },
  audio_tts_speak: { requiredPermission: 'computer.files.write', mutating: true, sensitive: false },
  notebooklm_prepare_sources: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  notebooklm_open: { requiredPermission: 'computer.windows', mutating: true, sensitive: false },
  notebooklm_verify_output: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  gemini_inspect_session: { requiredPermission: 'computer.observe', mutating: false, sensitive: false },
  gemini_open_web: { requiredPermission: 'computer.windows', mutating: true, sensitive: false },
  gemini_analyze_files: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  gemini_verify_report: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  video_probe_media: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  video_plan_edit: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  video_verify_export: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  davinci_probe_environment: { requiredPermission: 'computer.observe', mutating: false, sensitive: false },
  davinci_project_action: { requiredPermission: 'computer.windows', mutating: true, sensitive: false },
  davinci_import_media: { requiredPermission: 'computer.files.read', mutating: true, sensitive: false },
  davinci_build_timeline: { requiredPermission: 'computer.windows', mutating: true, sensitive: false },
  davinci_render_export: { requiredPermission: 'computer.files.write', mutating: true, sensitive: true },
  presentation_create: { requiredPermission: 'computer.files.write', mutating: true, sensitive: false },
  presentation_inspect: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  presentation_render_previews: { requiredPermission: 'computer.files.read', mutating: false, sensitive: false },
  os_open_app: { requiredPermission: 'computer.windows', mutating: true, sensitive: false },
  os_close_app: { requiredPermission: 'computer.windows', mutating: true, sensitive: true },
  os_list_windows: { requiredPermission: 'computer.observe', mutating: false, sensitive: false },
  os_focus_window: { requiredPermission: 'computer.windows', mutating: true, sensitive: false },
  uia_inspect_window: { requiredPermission: 'computer.observe', mutating: false, sensitive: false },
  uia_action: { requiredPermission: 'computer.mouse', mutating: true, sensitive: false },
  input_key_hold: { requiredPermission: 'computer.keyboard', mutating: true, sensitive: false },
  input_mouse_move_relative: { requiredPermission: 'computer.mouse', mutating: true, sensitive: false },
  input_mouse_drag: { requiredPermission: 'computer.mouse', mutating: true, sensitive: false },
};

export const LOCAL_SHELL_CLASSIFICATION: Record<string, ToolClassification> = {
  shell_exec: { requiredPermission: 'computer.terminal', mutating: true, sensitive: false },
  code_run: { requiredPermission: 'computer.terminal', mutating: true, sensitive: false },
  code_runner_status: { requiredPermission: 'computer.observe', mutating: false, sensitive: false },
};

export function resolveToolSource(toolName: string): ComputerToolSource {
  if (toolName in LOCAL_SHELL_CLASSIFICATION) return 'local_shell';
  if (toolName in LOCAL_FS_CLASSIFICATION) return 'local_fs';
  if (toolName.startsWith('fs_') || toolName.startsWith('presentation_')) return 'local_fs';
  return 'desk_mcp';
}

const OBSERVE_TOOLS = new Set([
  'computer_screenshot', 'computer_ocr', 'computer_screeninfo', 'computer_read_screen',
  'computer_find', 'computer_element_at', 'computer_read_table', 'computer_verify_state',
  'computer_wait_element', 'computer_wait_window', 'computer_windows', 'computer_active_window',
  'computer_cursor', 'computer_clipboard_get', 'computer_permissions', 'computer_wait',
  'computer_browser_list', 'computer_browser_tree', 'computer_browser_descendants',
]);

const MOUSE_TOOLS = new Set([
  'computer_click', 'computer_move', 'computer_mouse_move', 'computer_mouse_button',
  'computer_drag', 'computer_polyline', 'computer_scroll', 'computer_invoke',
  'computer_select', 'computer_select_text', 'computer_browser_click',
]);

const KEYBOARD_TOOLS = new Set([
  'computer_type', 'computer_key', 'computer_key_down', 'computer_key_up',
  'computer_set_value', 'computer_clipboard_set',
]);

const WINDOW_TOOLS = new Set([
  'computer_focus', 'computer_window_set_frame', 'computer_close_window', 'computer_launch',
  'computer_desktop', 'computer_browser_start', 'computer_browser_eval',
  'computer_batch', 'computer_selftest', 'computer_bench',
]);

const SENSITIVE_TOOLS = new Set([
  'computer_close_window', 'computer_launch', 'computer_desktop', 'computer_browser_eval', 'fs_delete',
]);

export function classifyTool(toolName: string): ToolClassification {
  if (toolName in LOCAL_FS_CLASSIFICATION) return LOCAL_FS_CLASSIFICATION[toolName];
  if (toolName in LOCAL_SHELL_CLASSIFICATION) return LOCAL_SHELL_CLASSIFICATION[toolName];
  if (OBSERVE_TOOLS.has(toolName)) return { requiredPermission: 'computer.observe', mutating: false, sensitive: false };
  if (MOUSE_TOOLS.has(toolName)) return { requiredPermission: 'computer.mouse', mutating: true, sensitive: false };
  if (KEYBOARD_TOOLS.has(toolName)) return { requiredPermission: 'computer.keyboard', mutating: true, sensitive: false };
  if (WINDOW_TOOLS.has(toolName)) {
    return { requiredPermission: 'computer.windows', mutating: true, sensitive: SENSITIVE_TOOLS.has(toolName) };
  }
  return { requiredPermission: 'computer.windows', mutating: true, sensitive: true };
}
