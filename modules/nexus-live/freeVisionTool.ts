import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import {
  findOllamaVisionModels,
  resetVisionProviderCaches,
  runVisionProviders,
} from './visionProviders.ts';

export { findOllamaVisionModels, resetVisionProviderCaches };

export interface ParsedLocateResult {
  found: boolean;
  x: number;
  y: number;
  normX: number;
  normY: number;
  label: string;
}

export function parseNormalizedCoords(
  raw: string,
  screenWidth: number,
  screenHeight: number,
): ParsedLocateResult | null {
  const jsonMatch = raw.match(/\{[\s\S]*?\}/);
  if (!jsonMatch) return null;
  try {
    const parsed = JSON.parse(jsonMatch[0]) as {
      found?: boolean;
      x?: number;
      y?: number;
      label?: string;
    };
    if (!parsed.found) {
      return { found: false, x: 0, y: 0, normX: 0, normY: 0, label: String(parsed.label ?? '') };
    }
    const normX = Math.max(0, Math.min(1000, Number(parsed.x)));
    const normY = Math.max(0, Math.min(1000, Number(parsed.y)));
    if (!Number.isFinite(normX) || !Number.isFinite(normY)) return null;
    return {
      found: true,
      normX,
      normY,
      x: Math.round((normX / 1000) * screenWidth),
      y: Math.round((normY / 1000) * screenHeight),
      label: String(parsed.label ?? '').trim(),
    };
  } catch {
    return null;
  }
}

export function getPrimaryScreenSize(): { width: number; height: number } {
  try {
    const res = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Add-Type -AssemblyName System.Windows.Forms; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; Write-Output "$($b.Width)x$($b.Height)"',
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 4000 },
    );
    const m = (res.stdout || '').trim().match(/^(\d+)x(\d+)$/);
    if (m) return { width: Number(m[1]), height: Number(m[2]) };
  } catch {
    // Fallback below
  }
  return { width: 1920, height: 1080 };
}

function captureScreenJpegBase64(scale = 0.55, quality = 72): { base64: string; width: number; height: number } | null {
  const tmpFile = path.join(os.tmpdir(), `nexus-live-vision-${Date.now()}.jpg`);
  const safePath = tmpFile.replace(/'/g, "''");
  const ps = [
    'Add-Type -AssemblyName System.Windows.Forms,System.Drawing',
    '$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
    '$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)',
    '$g = [System.Drawing.Graphics]::FromImage($bmp)',
    '$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)',
    `$sw = [int]($b.Width * ${scale}); $sh = [int]($b.Height * ${scale})`,
    '$scaled = New-Object System.Drawing.Bitmap($sw, $sh)',
    '$gs = [System.Drawing.Graphics]::FromImage($scaled)',
    '$gs.DrawImage($bmp, 0, 0, $sw, $sh)',
    '$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" }',
    '$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)',
    `$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]${quality})`,
    `$scaled.Save('${safePath}', $codec, $ep)`,
    '$ep.Dispose(); $gs.Dispose(); $scaled.Dispose(); $g.Dispose(); $bmp.Dispose()',
    'Write-Output "$($b.Width)x$($b.Height)"',
  ].join('; ');
  try {
    const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
    });
    if (res.status !== 0 || !fs.existsSync(tmpFile)) return null;
    const base64 = fs.readFileSync(tmpFile).toString('base64');
    const m = (res.stdout || '').trim().match(/(\d+)x(\d+)/);
    return {
      base64,
      width: m ? Number(m[1]) : 1920,
      height: m ? Number(m[2]) : 1080,
    };
  } catch {
    return null;
  } finally {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup error
    }
  }
}

export async function analyzeScreenFree(input: {
  question: string;
  mode: 'describe' | 'locate';
  target?: string;
}): Promise<{ ok: boolean; summary: string; provider?: string; coords?: ParsedLocateResult }> {
  if (killSwitch.isStopped()) {
    return { ok: false, summary: 'Emergency Stop aktywny — zablokowano podgląd ekranu.' };
  }
  const capture = captureScreenJpegBase64(0.55, 72);
  if (!capture) {
    return { ok: false, summary: 'Nie udało się wykonać zrzutu ekranu.' };
  }

  const prompt = input.mode === 'locate'
    ? `Znajdź na tym zrzucie ekranu element: "${input.target || input.question}". Odpowiedz WYŁĄCZNIE czystym JSON-em: {"found": true, "x": 0..1000, "y": 0..1000, "label": "nazwa"} lub {"found": false, "x": 0, "y": 0, "label": ""}.`
    : `${input.question}\nOdpowiedz bardzo zwięźle po polsku (maks. 2 krótkie zdania).`;

  const res = await runVisionProviders(prompt, capture.base64, 'screen');
  if (res) {
    if (input.mode === 'locate') {
      const coords = parseNormalizedCoords(res.text, capture.width, capture.height);
      return { ok: Boolean(coords?.found), summary: res.text, provider: res.provider, coords: coords ?? undefined };
    }
    return { ok: true, summary: res.text, provider: res.provider };
  }

  return { ok: false, summary: 'Brak dostępnego modelu wizyjnego (Gemini / Ollama VL / OpenRouter Free).' };
}

export function computeCursorCropRect(
  cx: number,
  cy: number,
  screenWidth: number,
  screenHeight: number,
  radiusX = 260,
  radiusY = 180,
): { left: number; top: number; width: number; height: number; relX: number; relY: number } {
  const width = Math.min(screenWidth, radiusX * 2);
  const height = Math.min(screenHeight, radiusY * 2);
  const left = Math.max(0, Math.min(screenWidth - width, Math.round(cx - width / 2)));
  const top = Math.max(0, Math.min(screenHeight - height, Math.round(cy - height / 2)));
  return {
    left,
    top,
    width,
    height,
    relX: Math.max(0, Math.min(width, Math.round(cx - left))),
    relY: Math.max(0, Math.min(height, Math.round(cy - top))),
  };
}

export async function getCursorPosition(): Promise<{ x: number; y: number }> {
  try {
    const res = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Add-Type -AssemblyName System.Windows.Forms; $p = [System.Windows.Forms.Cursor]::Position; Write-Output "$($p.X)x$($p.Y)"',
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 3000 },
    );
    const m = (res.stdout || '').trim().match(/^(-?\d+)x(-?\d+)$/);
    if (m) return { x: Number(m[1]), y: Number(m[2]) };
  } catch {
    // Fallback below
  }
  return { x: 960, y: 540 };
}

function captureCursorCropJpegBase64(
  cx: number,
  cy: number,
  radiusX = 260,
  radiusY = 180,
): { base64: string; width: number; height: number } | null {
  const screen = getPrimaryScreenSize();
  const rect = computeCursorCropRect(cx, cy, screen.width, screen.height, radiusX, radiusY);
  const tmpFile = path.join(os.tmpdir(), `nexus-live-cursor-${Date.now()}.jpg`);
  const safePath = tmpFile.replace(/'/g, "''");
  const ps = [
    'Add-Type -AssemblyName System.Windows.Forms,System.Drawing',
    `$bmp = New-Object System.Drawing.Bitmap(${rect.width}, ${rect.height})`,
    '$g = [System.Drawing.Graphics]::FromImage($bmp)',
    `$g.CopyFromScreen(${rect.left}, ${rect.top}, 0, 0, $bmp.Size)`,
    '$pen = New-Object System.Drawing.Pen([System.Drawing.Color]::Red, 2)',
    `$g.DrawEllipse($pen, ${rect.relX - 10}, ${rect.relY - 10}, 20, 20)`,
    `$g.DrawLine($pen, ${rect.relX - 16}, ${rect.relY}, ${rect.relX + 16}, ${rect.relY})`,
    `$g.DrawLine($pen, ${rect.relX}, ${rect.relY - 16}, ${rect.relX}, ${rect.relY + 16})`,
    `$bmp.Save('${safePath}', [System.Drawing.Imaging.ImageFormat]::Jpeg)`,
    '$pen.Dispose(); $g.Dispose(); $bmp.Dispose()',
  ].join('; ');
  try {
    const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
    });
    if (res.status !== 0 || !fs.existsSync(tmpFile)) return null;
    return {
      base64: fs.readFileSync(tmpFile).toString('base64'),
      width: rect.width,
      height: rect.height,
    };
  } catch {
    return null;
  } finally {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup error
    }
  }
}

export async function analyzeUnderCursor(input: {
  question: string;
  radiusX?: number;
  radiusY?: number;
}): Promise<{ ok: boolean; summary: string; provider?: string }> {
  if (killSwitch.isStopped()) {
    return { ok: false, summary: 'Emergency Stop aktywny — zablokowano podgląd pod kursorem.' };
  }
  const cursor = await getCursorPosition();
  const capture = captureCursorCropJpegBase64(cursor.x, cursor.y, input.radiusX ?? 260, input.radiusY ?? 180);
  if (!capture) {
    return { ok: false, summary: 'Nie udało się wykonać wycinka ekranu pod kursorem.' };
  }
  const prompt = `${input.question}\nCzerwony celownik wskazuje dokładną pozycję kursora myszki. Odpowiedz zwięźle po polsku (maks. 2 krótkie zdania).`;

  const res = await runVisionProviders(prompt, capture.base64, 'cursor');
  if (res) return { ok: true, summary: res.text, provider: res.provider };

  return { ok: false, summary: 'Brak dostępnego modelu wizyjnego do analizy pod kursorem.' };
}

export async function visualClickFree(target: string): Promise<{ ok: boolean; summary: string }> {
  if (killSwitch.isStopped()) {
    return { ok: false, summary: 'Emergency Stop aktywny — zablokowano kliknięcie.' };
  }
  const res = await analyzeScreenFree({ question: target, mode: 'locate', target });
  if (!res.ok || !res.coords?.found) {
    return { ok: false, summary: `Nie znaleziono wizyjnie elementu "${target}". ${res.summary}`.trim() };
  }
  if (killSwitch.isStopped()) {
    return { ok: false, summary: 'Emergency Stop aktywny — przerwano kliknięcie.' };
  }
  const { x, y, label } = res.coords;
  const ps = [
    'Add-Type -MemberDefinition "[DllImport(\\"user32.dll\\")] public static extern bool SetCursorPos(int X, int Y); [DllImport(\\"user32.dll\\")] public static extern void mouse_event(int f, int x, int y, int d, int e);" -Name U -Namespace W',
    `[W.U]::SetCursorPos(${x}, ${y}) | Out-Null`,
    '[W.U]::mouse_event(0x0002, 0, 0, 0, 0); [W.U]::mouse_event(0x0004, 0, 0, 0, 0)',
  ].join('; ');
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    windowsHide: true,
    shell: false,
    stdio: 'ignore',
  });
  child.unref();
  return { ok: true, summary: `Kliknięto wizyjnie "${label || target}" (${x}, ${y}).` };
}
