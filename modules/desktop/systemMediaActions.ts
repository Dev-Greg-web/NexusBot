import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import {
  offlineCloudUnavailable,
  offlineConfirmationRequired,
  offlineEmergencyStop,
  offlineError,
  offlineFact,
  offlineOk,
  type OfflineActionResult,
} from './offlineActionResult.ts';
import { findInstalledApp } from './startupAppIndex.ts';

const require = createRequire(import.meta.url);

export type MediaControlOp = 'play_pause' | 'next' | 'prev' | 'stop';
export type SettingsPageKey =
  | 'wifi' | 'bluetooth' | 'display' | 'sound' | 'apps'
  | 'updates' | 'startup' | 'battery' | 'storage' | 'privacy';

const SETTINGS_URI_MAP: Record<SettingsPageKey, string> = {
  wifi: 'ms-settings:network-wifi',
  bluetooth: 'ms-settings:bluetooth',
  display: 'ms-settings:display',
  sound: 'ms-settings:sound',
  apps: 'ms-settings:appsfeatures',
  updates: 'ms-settings:windowsupdate',
  startup: 'ms-settings:startupapps',
  battery: 'ms-settings:batterysaver',
  storage: 'ms-settings:storagesense',
  privacy: 'ms-settings:privacy',
};

function guardLocal(action: string, started: number): OfflineActionResult | null {
  if (getRuntimeConfig().isCloud || process.platform !== 'win32') {
    return offlineCloudUnavailable(action, performance.now() - started);
  }
  try {
    killSwitch.assertAuthorized();
  } catch {
    return offlineEmergencyStop(action, performance.now() - started);
  }
  return null;
}

function sendVk(vk: number): boolean {
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const keybdEvent = user32.func('void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)');
    keybdEvent(vk, 0, 0, 0);
    keybdEvent(vk, 0, 0x0002, 0);
    return true;
  } catch {
    return false;
  }
}

function runPs(script: string, extraEnv: Record<string, string> = {}, timeoutMs = 6000) {
  return spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${script}`],
    { env: { ...process.env, ...extraEnv }, encoding: 'utf8', windowsHide: true, timeout: timeoutMs },
  );
}

export function executeMediaKeyAction(op: MediaControlOp): OfflineActionResult {
  const started = performance.now();
  const action = `media:${op}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;
  const vkMap: Record<MediaControlOp, number> = {
    play_pause: 0xb3,
    next: 0xb0,
    prev: 0xb1,
    stop: 0xb2,
  };
  return sendVk(vkMap[op])
    ? offlineOk(action, performance.now() - started)
    : offlineError(action, 'ACTION_FAILED', 'nie udało się wysłać klawisza multimedialnego', performance.now() - started);
}

export function executeVolumeAction(
  op: 'up' | 'down' | 'set' | 'mute' | 'unmute',
  level?: number,
  steps = 5,
): OfflineActionResult {
  const started = performance.now();
  const action = `system:volume:${op}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;

  if (op === 'mute' || op === 'unmute') {
    return sendVk(0xad)
      ? offlineOk(action, performance.now() - started)
      : offlineError(action, 'ACTION_FAILED', 'nie udało się przełączyć wyciszenia', performance.now() - started);
  }
  const safeSteps = Math.max(1, Math.min(25, Math.round(steps)));
  if (op === 'set' && typeof level === 'number') {
    const clamped = Math.max(0, Math.min(100, Math.round(level)));
    const upSteps = Math.round(clamped / 2);
    const script = `$ws = New-Object -ComObject WScript.Shell; 1..50 | ForEach-Object { $ws.SendKeys([char]174) }; if (${upSteps} -gt 0) { 1..${upSteps} | ForEach-Object { $ws.SendKeys([char]175) } }`;
    const r = runPs(script, {}, 4000);
    return r.status === 0 ? offlineOk(action, performance.now() - started) : offlineError(action, 'ACTION_FAILED', 'nie udało się ustawić głośności', performance.now() - started);
  }
  const vk = op === 'down' ? 0xae : 0xaf;
  for (let i = 0; i < safeSteps; i++) sendVk(vk);
  return offlineOk(action, performance.now() - started);
}

export function executeMicAction(op: 'mic_mute' | 'mic_unmute'): OfflineActionResult {
  const started = performance.now();
  const action = `system:${op}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;
  const muteFlag = op === 'mic_mute' ? '$true' : '$false';
  const script = `
$res = Get-AudioDevice -List -ErrorAction SilentlyContinue | Where-Object { $_.Type -eq 'Recording' -and $_.Default }
if ($res) { Set-AudioDevice -InputMute ${muteFlag} | Out-Null; exit 0 }
exit 2
`;
  const r = runPs(script, {}, 4000);
  if (r.status === 0) return offlineOk(action, performance.now() - started);
  return offlineError(action, 'ACTION_FAILED', 'sterowanie mikrofonem wymaga modułu AudioDeviceCmdlets', performance.now() - started, true);
}

export function executeBrightnessAction(level: number): OfflineActionResult {
  const started = performance.now();
  const action = `system:brightness:${level}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;
  const clamped = Math.max(0, Math.min(100, Math.round(level)));
  const r = runPs(`(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1, ${clamped})`, {}, 5000);
  return r.status === 0
    ? offlineOk(action, performance.now() - started)
    : offlineError(action, 'ACTION_FAILED', 'nie udało się zmienić jasności ekranu', performance.now() - started);
}

export function executeThemeModeAction(mode: 'dark_mode' | 'light_mode'): OfflineActionResult {
  const started = performance.now();
  const action = `system:${mode}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;
  const val = mode === 'light_mode' ? 1 : 0;
  const r = runPs(
    `$p='HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'; Set-ItemProperty -Path $p -Name AppsUseLightTheme -Value ${val}; Set-ItemProperty -Path $p -Name SystemUsesLightTheme -Value ${val}`,
    {}, 4000,
  );
  return r.status === 0
    ? offlineOk(action, performance.now() - started)
    : offlineError(action, 'ACTION_FAILED', 'nie udało się zmienić motywu systemu', performance.now() - started);
}

export function executeOpenSettingsAction(page: SettingsPageKey | 'task_manager'): OfflineActionResult {
  const started = performance.now();
  const action = `system:open:${page}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;
  if (page === 'task_manager') {
    const child = spawn('taskmgr.exe', [], { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
    return offlineOk(action, performance.now() - started);
  }
  const uri = SETTINGS_URI_MAP[page];
  const child = spawn('explorer.exe', [uri], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
  return offlineOk(action, performance.now() - started);
}

export function executeScreenshotAction(mode: 'screenshot_save' | 'screenshot_clipboard' | 'snipping_tool'): OfflineActionResult {
  const started = performance.now();
  const action = `system:${mode}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;
  if (mode === 'snipping_tool') {
    const child = spawn('explorer.exe', ['ms-screenclip:'], { detached: true, stdio: 'ignore', windowsHide: false });
    child.unref();
    return offlineOk(action, performance.now() - started);
  }
  const savePath = path.join(os.homedir(), 'Pictures', `Nexus_${Date.now()}.png`);
  const script = mode === 'screenshot_clipboard'
    ? `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height); $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); [System.Windows.Forms.Clipboard]::SetImage($bmp)`
    : `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height); $g=[System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $bmp.Save($env:NEXUS_SHOT_PATH,[System.Drawing.Imaging.ImageFormat]::Png)`;
  const r = runPs(script, { NEXUS_SHOT_PATH: savePath }, 6000);
  if (r.status !== 0) return offlineError(action, 'ACTION_FAILED', 'nie udało się wykonać zrzutu ekranu', performance.now() - started);
  return mode === 'screenshot_save'
    ? offlineFact(action, `Zapisano: ${path.basename(savePath)}.`, performance.now() - started, { path: savePath })
    : offlineOk(action, performance.now() - started);
}

export function executePowerAction(
  op: 'lock_pc' | 'sleep_pc' | 'empty_recycle_bin' | 'restart_pc' | 'shutdown_pc',
): OfflineActionResult {
  const started = performance.now();
  const action = `system:${op}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;
  if (op === 'empty_recycle_bin' || op === 'restart_pc' || op === 'shutdown_pc') {
    const labels = { empty_recycle_bin: 'opróżnienie kosza', restart_pc: 'restart komputera', shutdown_pc: 'wyłączenie komputera' };
    return offlineConfirmationRequired(action, labels[op], performance.now() - started);
  }
  if (op === 'lock_pc') {
    const child = spawn('rundll32.exe', ['user32.dll,LockWorkStation'], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return offlineOk(action, performance.now() - started);
  }
  const child = spawn('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  return offlineOk(action, performance.now() - started);
}

export function executeAppUtilityAction(
  op: 'check_running' | 'open_location' | 'copy_path' | 'open_admin' | 'force_close',
  appQuery: string,
): OfflineActionResult {
  const started = performance.now();
  const action = `app:${op}:${appQuery}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;
  if (op === 'open_admin') return offlineConfirmationRequired(action, `uruchomienie „${appQuery}” jako administrator`, performance.now() - started);
  if (op === 'force_close') return offlineConfirmationRequired(action, `wymuszone zamknięcie „${appQuery}”`, performance.now() - started);

  const app = findInstalledApp(appQuery);
  if (op === 'check_running') {
    const key = (app?.name ?? appQuery).replace(/[^\p{L}\p{N}\s._-]/gu, '').trim();
    const r = runPs(`@(Get-Process | Where-Object { $_.ProcessName -like "*$env:NX_Q*" -or $_.MainWindowTitle -like "*$env:NX_Q*" }).Count`, { NX_Q: key }, 4000);
    const running = Number((r.stdout || '0').trim()) > 0;
    return offlineFact(action, running ? 'Tak.' : 'Nie.', performance.now() - started, { running });
  }
  if (!app || app.launchKind === 'uwp' || !existsSync(app.target)) {
    return offlineError(action, 'APP_NOT_FOUND', `nie znaleziono lokalizacji dla „${appQuery}”`, performance.now() - started);
  }
  if (op === 'copy_path') {
    const r = runPs('Set-Clipboard -Value $env:NX_PATH', { NX_PATH: app.target }, 4000);
    return r.status === 0 ? offlineOk(action, performance.now() - started) : offlineError(action, 'ACTION_FAILED', 'nie udało się skopiować ścieżki', performance.now() - started);
  }
  const child = spawn('explorer.exe', ['/select,', app.target], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
  return offlineOk(action, performance.now() - started);
}

export function executeSystemStatusFact(
  kind: 'all' | 'battery' | 'ram' | 'cpu' | 'disk' | 'time' | 'date' | 'ip' | 'wifi',
): OfflineActionResult {
  const started = performance.now();
  const action = `status:${kind}`;
  const blocked = guardLocal(action, started);
  if (blocked) return blocked;
  const now = new Date();
  if (kind === 'time') return offlineFact(action, `Godzina: ${now.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })}.`, performance.now() - started);
  if (kind === 'date') return offlineFact(action, `Data: ${now.toLocaleDateString('pl-PL')}.`, performance.now() - started);
  if (kind === 'ip') {
    const nets = os.networkInterfaces();
    const ips = Object.values(nets).flat().filter((n): n is os.NetworkInterfaceInfo => Boolean(n && n.family === 'IPv4' && !n.internal)).map((n) => n.address);
    return offlineFact(action, ips.length > 0 ? `IP: ${ips[0]}.` : 'Brak IP.', performance.now() - started, { ips });
  }
  if (kind === 'wifi') {
    const r = runPs(`(netsh wlan show interfaces | Select-String '^\\s*SSID\\s*:' | Select-Object -First 1) -replace '^\\s*SSID\\s*:\\s*',''`, {}, 4000);
    const ssid = (r.stdout || '').trim();
    return offlineFact(action, ssid ? `Wi-Fi: ${ssid}.` : 'Wi-Fi: rozłączono.', performance.now() - started, { ssid });
  }
  const script = `
$os = Get-CimInstance Win32_OperatingSystem
$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
$bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
$c = Get-PSDrive -Name C -ErrorAction SilentlyContinue
@{
  cpu = [math]::Round([double]$cpu, 0)
  ramUsed = [math]::Round(($os.TotalVisibleMemorySize - $os.FreePhysicalMemory)/1MB, 1)
  ramTotal = [math]::Round($os.TotalVisibleMemorySize/1MB, 1)
  bat = if ($bat) { [int]$bat.EstimatedChargeRemaining } else { $null }
  diskFree = if ($c) { [math]::Round($c.Free/1GB, 1) } else { $null }
} | ConvertTo-Json -Compress`;
  const r = runPs(script, {}, 6000);
  if (r.status !== 0 || !r.stdout.trim()) return offlineError(action, 'ACTION_FAILED', 'nie udało się odczytać stanu PC', performance.now() - started);
  const st = JSON.parse(r.stdout.trim()) as { cpu: number; ramUsed: number; ramTotal: number; bat: number | null; diskFree: number | null };
  if (kind === 'battery') return offlineFact(action, st.bat !== null ? `Bateria: ${st.bat}%.` : 'Brak baterii.', performance.now() - started, st);
  if (kind === 'cpu') return offlineFact(action, `CPU: ${st.cpu}%.`, performance.now() - started, st);
  if (kind === 'ram') return offlineFact(action, `RAM: ${st.ramUsed}/${st.ramTotal} GB.`, performance.now() - started, st);
  if (kind === 'disk') return offlineFact(action, st.diskFree !== null ? `Dysk C: ${st.diskFree} GB wolne.` : 'Brak danych dysku.', performance.now() - started, st);
  const batTxt = st.bat !== null ? `Bateria: ${st.bat}%, ` : '';
  return offlineFact(action, `${batTxt}CPU: ${st.cpu}%, RAM: ${st.ramUsed}/${st.ramTotal} GB, C: ${st.diskFree ?? '?'} GB wolne.`, performance.now() - started, st);
}
