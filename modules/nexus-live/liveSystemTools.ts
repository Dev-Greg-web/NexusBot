import { spawnSync } from 'node:child_process';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { wrapUntrustedScreenContent } from '../computer-use/screenContentGuard.ts';

export interface LiveSystemToolResult {
  ok: boolean;
  summary: string;
  data?: unknown;
}

function runPs(script: string, extraEnv: Record<string, string> = {}, timeoutMs = 6000) {
  return spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${script}`],
    { env: { ...process.env, ...extraEnv }, encoding: 'utf8', windowsHide: true, timeout: timeoutMs },
  );
}

export function executeLiveSystemTool(
  name: string,
  args: Record<string, unknown>,
): LiveSystemToolResult {
  if (killSwitch.isStopped()) {
    return { ok: false, summary: 'Emergency Stop aktywny — zablokowano akcję systemową.' };
  }
  if (process.platform !== 'win32') {
    return { ok: false, summary: 'Narzędzia systemowe LIVE są obsługiwane na Windows.' };
  }

  switch (name) {
    case 'system_volume': {
      const action = String(args.action || 'up').toLowerCase();
      const rawLevel = typeof args.level === 'number' ? Math.max(0, Math.min(100, Math.round(args.level))) : null;
      const steps = typeof args.steps === 'number' ? Math.max(1, Math.min(25, Math.round(args.steps))) : 5;
      let script = '$ws = New-Object -ComObject WScript.Shell; ';
      if (action === 'mute' || action === 'toggle_mute') {
        script += '$ws.SendKeys([char]173)';
      } else if (action === 'set' && rawLevel !== null) {
        const upSteps = Math.round(rawLevel / 2);
        script += `1..50 | ForEach-Object { $ws.SendKeys([char]174) }; if (${upSteps} -gt 0) { 1..${upSteps} | ForEach-Object { $ws.SendKeys([char]175) } }`;
      } else if (action === 'down') {
        script += `1..${steps} | ForEach-Object { $ws.SendKeys([char]174) }`;
      } else {
        script += `1..${steps} | ForEach-Object { $ws.SendKeys([char]175) }`;
      }
      const res = runPs(script, {}, 4000);
      if (res.status !== 0) return { ok: false, summary: 'Nie udało się zmienić głośności.' };
      if (action === 'mute' || action === 'toggle_mute') return { ok: true, summary: 'Przełączono wyciszenie dźwięku.' };
      if (action === 'set' && rawLevel !== null) return { ok: true, summary: `Ustawiono głośność na około ${rawLevel}%.` };
      return { ok: true, summary: action === 'down' ? 'Ściszono komputer.' : 'Podgłośniono komputer.' };
    }

    case 'system_window_layout': {
      const op = String(args.op || 'list_windows').toLowerCase();
      if (op === 'list_windows') {
        const res = runPs(
          'Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | Select-Object -First 15 ProcessName, MainWindowTitle | ConvertTo-Json -Compress',
          {},
          5000,
        );
        if (res.status !== 0 || !res.stdout.trim()) return { ok: false, summary: 'Nie udało się pobrać listy okien.' };
        try {
          const parsed = JSON.parse(res.stdout.trim());
          const list = Array.isArray(parsed) ? parsed : [parsed];
          const titles = list.map((w: { ProcessName?: string; MainWindowTitle?: string }) => `${w.ProcessName}: ${w.MainWindowTitle}`).slice(0, 10);
          return { ok: true, summary: `Otwarte okna (${titles.length}): ${titles.join(' | ')}`, data: list };
        } catch {
          return { ok: false, summary: 'Nie udało się odczytać listy okien.' };
        }
      }

      const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class NexusWinOp {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
}
"@
$h = [NexusWinOp]::GetForegroundWindow()
if ($h -eq [IntPtr]::Zero) { exit 2 }
$op = $env:NEXUS_WIN_OP
if ($op -eq 'minimize') { [NexusWinOp]::ShowWindow($h, 6) | Out-Null; exit 0 }
if ($op -eq 'maximize') { [NexusWinOp]::ShowWindow($h, 3) | Out-Null; exit 0 }
if ($op -eq 'restore') { [NexusWinOp]::ShowWindow($h, 9) | Out-Null; exit 0 }
$wa = [System.Windows.Forms.Screen]::FromHandle($h).WorkingArea
$halfW = [int]($wa.Width / 2)
[NexusWinOp]::ShowWindow($h, 9) | Out-Null
if ($op -eq 'snap_left') { [NexusWinOp]::MoveWindow($h, $wa.X, $wa.Y, $halfW, $wa.Height, $true) | Out-Null; exit 0 }
if ($op -eq 'snap_right') { [NexusWinOp]::MoveWindow($h, $wa.X + $halfW, $wa.Y, $wa.Width - $halfW, $wa.Height, $true) | Out-Null; exit 0 }
exit 3
`;
      const res = runPs(ps, { NEXUS_WIN_OP: op }, 5000);
      if (res.status !== 0) return { ok: false, summary: `Nie udało się wykonać operacji na oknie (${op}).` };
      const labels: Record<string, string> = {
        minimize: 'Zminimalizowano aktywne okno.',
        maximize: 'Zmaksymalizowano aktywne okno.',
        restore: 'Przywrócono rozmiar okna.',
        snap_left: 'Przypięto okno do lewej połowy ekranu.',
        snap_right: 'Przypięto okno do prawej połowy ekranu.',
      };
      return { ok: true, summary: labels[op] ?? 'Zmieniono układ okna.' };
    }

    case 'system_clipboard': {
      const op = String(args.op || 'read').toLowerCase();
      if (op === 'write') {
        const text = String(args.text ?? '');
        const res = runPs('Set-Clipboard -Value $env:NEXUS_CLIP', { NEXUS_CLIP: text }, 4000);
        return res.status === 0
          ? { ok: true, summary: `Skopiowano do schowka (${text.length} zn.).` }
          : { ok: false, summary: 'Nie udało się zapisać do schowka.' };
      }
      const res = runPs('Get-Clipboard -Raw -ErrorAction SilentlyContinue', {}, 4000);
      const raw = (res.stdout || '').trim();
      if (!raw) return { ok: true, summary: 'Schowek jest pusty.' };
      const guarded = wrapUntrustedScreenContent('computer_clipboard_get', raw.slice(0, 3000));
      return { ok: true, summary: guarded, data: { chars: raw.length } };
    }

    case 'system_status': {
      const ps = `
$os = Get-CimInstance Win32_OperatingSystem
$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
$bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
$drives = Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Free -ne $null } | ForEach-Object { @{ name = $_.Name; freeGb = [math]::Round($_.Free / 1GB, 1) } }
@{
  cpuPct = [math]::Round([double]($cpu), 0)
  ramUsedGb = [math]::Round(($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) / 1MB, 1)
  ramTotalGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
  batteryPct = if ($bat) { [int]$bat.EstimatedChargeRemaining } else { $null }
  charging = if ($bat) { $bat.BatteryStatus -eq 2 } else { $null }
  drives = @($drives)
} | ConvertTo-Json -Compress
`;
      const res = runPs(ps, {}, 6000);
      if (res.status !== 0 || !res.stdout.trim()) return { ok: false, summary: 'Nie udało się odczytać stanu komputera.' };
      try {
        const st = JSON.parse(res.stdout.trim()) as {
          cpuPct: number; ramUsedGb: number; ramTotalGb: number;
          batteryPct: number | null; charging: boolean | null;
          drives: Array<{ name: string; freeGb: number }>;
        };
        const batPart = st.batteryPct !== null ? `Bateria ${st.batteryPct}%${st.charging ? ' (ładowanie)' : ''}, ` : '';
        const diskPart = (st.drives ?? []).slice(0, 2).map((d) => `dysk ${d.name}: ${d.freeGb} GB wolne`).join(', ');
        return {
          ok: true,
          summary: `${batPart}CPU ${st.cpuPct}%, RAM ${st.ramUsedGb} z ${st.ramTotalGb} GB${diskPart ? `, ${diskPart}` : ''}.`,
          data: st,
        };
      } catch {
        return { ok: false, summary: 'Nie udało się sparsować stanu komputera.' };
      }
    }

    default:
      return { ok: false, summary: `Nieznane narzędzie systemowe: ${name}` };
  }
}
