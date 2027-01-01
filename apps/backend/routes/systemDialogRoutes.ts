import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { promisify } from 'node:util';
import { getRuntimeConfig, unavailableInCloudPayload } from '../../../shared/config/runtimeMode.ts';
import { buildSanitizedProcessEnv } from '../../../shared/security/processEnv.ts';

const execFileAsync = promisify(execFile);

type SendJson = (res: ServerResponse, status: number, payload: unknown) => void;
type ReadJsonBody = (req: IncomingMessage) => Promise<Record<string, unknown>>;

/**
 * Opens the native Windows FolderBrowserDialog (TopMost) via PowerShell using a
 * temp UTF-8 .ps1 script (avoids brittle -EncodedCommand CLIXML stderr noise).
 */
export function buildPickFolderScript(): string {
  return [
    "$ProgressPreference = 'SilentlyContinue'",
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    'try { Add-Type -Name Win32Focus -Namespace NexusDialog -MemberDefinition \'[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int dwProcessId);\' | Out-Null } catch {}',
    'try { [void][NexusDialog.Win32Focus]::AllowSetForegroundWindow(-1) } catch {}',
    '$owner = New-Object System.Windows.Forms.Form',
    '$owner.TopMost = $true',
    "$owner.StartPosition = 'CenterScreen'",
    "$owner.FormBorderStyle = 'None'",
    '$owner.Size = New-Object System.Drawing.Size(1, 1)',
    '$owner.Opacity = 0.01',
    '$owner.ShowInTaskbar = $false',
    '$owner.Show()',
    '$owner.Activate()',
    '$owner.BringToFront()',
    'try { [void][NexusDialog.Win32Focus]::SetForegroundWindow($owner.Handle) } catch {}',
    '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
    "$dlg.Description = 'Wybierz folder roboczy dla NEXUS'",
    '$dlg.ShowNewFolderButton = $true',
    'if ($env:NEXUS_INIT_DIR -and (Test-Path -LiteralPath $env:NEXUS_INIT_DIR)) { $dlg.SelectedPath = $env:NEXUS_INIT_DIR }',
    '$result = $dlg.ShowDialog($owner)',
    '$owner.Close()',
    '$owner.Dispose()',
    'if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) { [Console]::Out.WriteLine($dlg.SelectedPath) }',
  ].join('\r\n');
}

async function pickWindowsFolder(initialDir?: string): Promise<{ ok: boolean; path: string | null; cancelled?: boolean; error?: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, path: null, error: 'Natywny wybór folderu jest dostępny tylko w systemie Windows.' };
  }
  const scriptLines = buildPickFolderScript();

  const scriptPath = path.join(os.tmpdir(), `nexus-pick-folder-${randomUUID()}.ps1`);
  try {
    await writeFile(scriptPath, `\uFEFF${scriptLines}`, 'utf8');
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      {
        timeout: 120_000,
        windowsHide: true,
        encoding: 'utf8',
        env: buildSanitizedProcessEnv({ NEXUS_INIT_DIR: initialDir ?? '' }),
      },
    );
    const chosen = (stdout ?? '').trim();
    if (!chosen) return { ok: false, cancelled: true, path: null };
    return { ok: true, path: chosen };
  } catch (err) {
    const stdout = typeof (err as { stdout?: unknown })?.stdout === 'string' ? (err as { stdout: string }).stdout.trim() : '';
    if (stdout) return { ok: true, path: stdout };
    const msg = err instanceof Error ? err.message : 'Nie udało się otworzyć okna wyboru folderu.';
    if (msg.includes('#< CLIXML') && !/Exception|Error/i.test(msg.replace(/#< CLIXML[\s\S]*$/m, ''))) {
      return { ok: false, cancelled: true, path: null };
    }
    return { ok: false, path: null, error: msg.replace(/#< CLIXML[\s\S]*$/m, '').trim() || 'Nie udało się otworzyć okna wyboru folderu.' };
  } finally {
    await unlink(scriptPath).catch(() => {});
  }
}

export async function handleSystemDialogRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  readJsonBody: ReadJsonBody,
  sendJson: SendJson,
): Promise<boolean> {
  if (method === 'POST' && pathname === '/api/system/pick-folder') {
    if (!getRuntimeConfig().capabilities.nativeFolderPickerEnabled) {
      sendJson(
        res,
        503,
        unavailableInCloudPayload(
          'native_folder_picker',
          'Natywny wybór folderu Windows jest niedostępny w trybie chmurowym (Render).',
        ),
      );
      return true;
    }
    const body = await readJsonBody(req).catch((err) => {
      if (err && typeof err === 'object' && 'status' in err) throw err;
      return {} as Record<string, unknown>;
    });
    const initialDir = typeof body.initialDir === 'string' ? body.initialDir.trim() : undefined;
    const result = await pickWindowsFolder(initialDir);
    sendJson(res, 200, result);
    return true;
  }
  return false;
}
