import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getSecret } from '../../shared/security/secrets.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';

const OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_FREE_VISION_MODELS = [
  'google/gemma-4-31b-it:free',
  'openrouter/free',
] as const;
const VISION_TIMEOUT_MS = 15_000;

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

function captureScreenJpegBase64(scale = 0.75): { base64: string; width: number; height: number } | null {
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
    `$scaled.Save('${safePath}', [System.Drawing.Imaging.ImageFormat]::Jpeg)`,
    '$gs.Dispose(); $scaled.Dispose(); $g.Dispose(); $bmp.Dispose()',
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

async function findOllamaVisionModels(): Promise<string[]> {
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 1200);
    const res = await fetch(`${OLLAMA_BASE_URL}/api/tags`, { signal: ac.signal });
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = (await res.json()) as { models?: Array<{ name?: string }> };
    const names = (data.models ?? []).map((m) => String(m.name ?? '')).filter(Boolean);
    const priority = ['qwen3-vl:4b-instruct', 'qwen3-vl:4b', 'qwen3-vl:2b-instruct', 'qwen3-vl:2b'];
    const ordered: string[] = [];
    for (const p of priority) {
      if (names.includes(p) && !ordered.includes(p)) ordered.push(p);
    }
    for (const n of names) {
      if (/(?:-vl|vision)/i.test(n) && !ordered.includes(n)) ordered.push(n);
    }
    return ordered;
  } catch {
    return [];
  }
}

async function callOllamaVision(
  model: string,
  prompt: string,
  base64: string,
): Promise<{ text: string | null; error?: string }> {
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), VISION_TIMEOUT_MS);
    const res = await fetch(`${OLLAMA_BASE_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt,
        images: [base64],
        stream: false,
        think: false,
        options: { num_ctx: 2048, temperature: 0.1 },
      }),
      signal: ac.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { text: null, error: `HTTP ${res.status}` };
    const data = (await res.json()) as { response?: string; error?: string };
    if (data.error) return { text: null, error: data.error };
    const text = data.response?.trim() || null;
    return text ? { text } : { text: null, error: 'empty_response' };
  } catch (err) {
    return { text: null, error: err instanceof Error ? err.message : String(err) };
  }
}

function readOpenRouterKey(): string | null {
  try {
    const fromVault = getSecret('openrouter');
    if (fromVault) return fromVault;
  } catch {
    // Vault unavailable
  }
  const fromEnv = process.env.OPENROUTER_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (!fs.existsSync(envPath)) return null;
    for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      if (line.slice(0, eq).trim() === 'OPENROUTER_API_KEY') {
        const val = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
        if (val) return val;
      }
    }
  } catch {
    // Ignore .env errors
  }
  return null;
}

async function callOpenRouterVision(prompt: string, base64: string): Promise<{ model: string; text: string } | null> {
  const apiKey = readOpenRouterKey();
  if (!apiKey) {
    console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'openrouter', reason: 'missing_key' }));
    return null;
  }
  for (const model of OPENROUTER_FREE_VISION_MODELS) {
    console.info('[nexus-live] free_vision_attempt', JSON.stringify({ provider: 'openrouter', model }));
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), VISION_TIMEOUT_MS);
      const res = await fetch(OPENROUTER_CHAT_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } },
              ],
            },
          ],
          max_tokens: 300,
          temperature: 0.2,
        }),
        signal: ac.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'openrouter', model, status: res.status }));
        continue;
      }
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const text = data.choices?.[0]?.message?.content?.trim();
      if (text) return { model, text };
      console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'openrouter', model, reason: 'empty_response' }));
    } catch (err) {
      console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'openrouter', model, reason: err instanceof Error ? err.message : String(err) }));
    }
  }
  return null;
}

export async function analyzeScreenFree(input: {
  question: string;
  mode: 'describe' | 'locate';
  target?: string;
}): Promise<{ ok: boolean; summary: string; provider?: string; coords?: ParsedLocateResult }> {
  if (killSwitch.isStopped()) {
    return { ok: false, summary: 'Emergency Stop aktywny — zablokowano podgląd ekranu.' };
  }
  const capture = captureScreenJpegBase64(0.75);
  if (!capture) {
    return { ok: false, summary: 'Nie udało się wykonać zrzutu ekranu.' };
  }

  const prompt = input.mode === 'locate'
    ? `Znajdź na tym zrzucie ekranu element: "${input.target || input.question}". Odpowiedz WYŁĄCZNIE czystym JSON-em: {"found": true, "x": 0..1000, "y": 0..1000, "label": "nazwa"} lub {"found": false, "x": 0, "y": 0, "label": ""}.`
    : `${input.question}\nOdpowiedz bardzo zwięźle po polsku (maks. 2 krótkie zdania).`;

  const ollamaModels = await findOllamaVisionModels();
  if (ollamaModels.length === 0) {
    console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'ollama', error: 'ollama_offline_or_no_vl_model' }));
  } else {
    for (const ollamaModel of ollamaModels) {
      console.info('[nexus-live] free_vision_attempt', JSON.stringify({ provider: 'ollama', model: ollamaModel }));
      const { text, error } = await callOllamaVision(ollamaModel, prompt, capture.base64);
      if (text) {
        if (input.mode === 'locate') {
          const coords = parseNormalizedCoords(text, capture.width, capture.height);
          return { ok: Boolean(coords?.found), summary: text, provider: `ollama/${ollamaModel}`, coords: coords ?? undefined };
        }
        return { ok: true, summary: text, provider: `ollama/${ollamaModel}` };
      }
      console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'ollama', model: ollamaModel, error: error ?? 'empty_response' }));
    }
  }

  const orRes = await callOpenRouterVision(prompt, capture.base64);
  if (orRes) {
    if (input.mode === 'locate') {
      const coords = parseNormalizedCoords(orRes.text, capture.width, capture.height);
      return { ok: Boolean(coords?.found), summary: orRes.text, provider: `openrouter/${orRes.model}`, coords: coords ?? undefined };
    }
    return { ok: true, summary: orRes.text, provider: `openrouter/${orRes.model}` };
  }

  return { ok: false, summary: 'Brak dostępnego darmowego modelu wizyjnego (Ollama VL / OpenRouter Free).' };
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

  const ollamaModels = await findOllamaVisionModels();
  for (const ollamaModel of ollamaModels) {
    console.info('[nexus-live] free_vision_attempt', JSON.stringify({ provider: 'ollama', model: ollamaModel, mode: 'cursor' }));
    const { text, error } = await callOllamaVision(ollamaModel, prompt, capture.base64);
    if (text) return { ok: true, summary: text, provider: `ollama/${ollamaModel}` };
    console.warn('[nexus-live] free_vision_failed', JSON.stringify({ provider: 'ollama', model: ollamaModel, error: error ?? 'empty_response' }));
  }

  const orRes = await callOpenRouterVision(prompt, capture.base64);
  if (orRes) return { ok: true, summary: orRes.text, provider: `openrouter/${orRes.model}` };

  return { ok: false, summary: 'Brak dostępnego darmowego modelu wizyjnego do analizy pod kursorem.' };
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
