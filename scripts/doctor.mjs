import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const startedAt = Date.now();
const LIVE = process.argv.includes('--live');
const ROOT = process.cwd();
const rows = [];

const addRow = (name, status, detail, hint = '') => rows.push({ name, status, detail, hint });

function runVersion(cmd, args = ['--version']) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'pipe'] })
      .trim()
      .split(/\r?\n/)[0];
  } catch {
    return null;
  }
}

async function pingJson(url, timeoutMs = 800) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, data: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, status: 0 };
  }
}

// 1. Node
addRow('Node.js', 'OK', process.version);

// 2. Python (matches shared/utils/pythonBin.ts lookup)
const pyCandidates = [process.env.NEXUS_PYTHON, 'python', 'python3', 'py'].filter(Boolean);
let pyFound = null;
for (const bin of pyCandidates) {
  const out = runVersion(bin, ['--version']);
  if (out) {
    pyFound = `${bin} (${out})`;
    break;
  }
}
addRow('Python', pyFound ? 'OK' : 'WARN', pyFound ?? 'nie znaleziono', pyFound ? '' : 'Zainstaluj Python 3.10+ lub ustaw NEXUS_PYTHON.');

// 3. FFmpeg
const ffmpegVer = runVersion('ffmpeg', ['-version']);
addRow('FFmpeg', ffmpegVer ? 'OK' : 'WARN', ffmpegVer ? ffmpegVer.slice(0, 48) : 'brak w PATH', ffmpegVer ? '' : 'Wymagane do Motion Studio i audio/video.');

// 4. Chrome CDP (9229)
const cdp = await pingJson('http://127.0.0.1:9229/json/version', 700);
addRow(
  'Chrome CDP (9229)',
  cdp.ok ? 'OK' : 'WARN',
  cdp.ok ? String(cdp.data?.Browser ?? 'połączono') : 'nie nasłuchuje',
  cdp.ok ? '' : 'Uruchom Chrome z --remote-debugging-port=9229 jeśli używasz automatyzacji WWW.',
);

// 5. Whisper & Piper local binaries/models
const localData = process.env.NEXUS_DATA_DIR || path.join(ROOT, 'data');
const whisperCandidates = [
  process.env.WHISPER_SERVER_PATH,
  path.join(localData, 'voice', 'whisper-server.exe'),
  path.join(ROOT, 'bin', 'whisper-server.exe'),
].filter(Boolean);
const whisperBin = whisperCandidates.find((p) => existsSync(p));
addRow('whisper-server.exe', whisperBin ? 'OK' : 'WARN', whisperBin ?? 'nie znaleziono', whisperBin ? '' : 'Opcjonalne — wymagane tylko do lokalnego Whisper.');

const piperCandidates = [
  process.env.PIPER_PATH,
  path.join(localData, 'voice', 'piper.exe'),
  path.join(ROOT, 'bin', 'piper.exe'),
].filter(Boolean);
const piperBin = piperCandidates.find((p) => existsSync(p));
addRow('piper.exe', piperBin ? 'OK' : 'WARN', piperBin ?? 'nie znaleziono', piperBin ? '' : 'Opcjonalne — fallback lokalnego TTS.');

// 6. Ollama (11434)
const ollama = await pingJson('http://127.0.0.1:11434/api/tags', 700);
const ollamaCount = ollama.ok && Array.isArray(ollama.data?.models) ? ollama.data.models.length : 0;
addRow(
  'Ollama (11434)',
  ollama.ok ? 'OK' : 'WARN',
  ollama.ok ? `online (${ollamaCount} modeli)` : 'offline',
  ollama.ok ? '' : 'Opcjonalne — uruchom Ollama lokalnie jeśli chcesz fallback offline.',
);

// 6b. AntiGravity CLI (agy)
const agyVer = runVersion('agy', ['--version']);
if (!agyVer) {
  addRow('AntiGravity CLI (agy)', 'WARN', 'brak w PATH', 'Opcjonalne — zainstaluj AntiGravity CLI jeśli chcesz osobną pulę konta.');
} else {
  let agyModels = '';
  try {
    agyModels = execFileSync('agy', ['models'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr).trim() : '';
    addRow('AntiGravity CLI (agy)', 'WARN', `${agyVer} (niezalogowany / błąd models)`, stderr.slice(0, 80) || 'Uruchom: agy login');
    agyModels = null;
  }
  if (agyModels !== null) {
    const count = agyModels.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('Available') && !l.startsWith('---')).length;
    addRow(
      'AntiGravity CLI (agy)',
      count > 0 ? 'OK' : 'WARN',
      count > 0 ? `${agyVer} (${count} modeli)` : `${agyVer} (0 modeli)`,
      count > 0 ? '' : 'Zaloguj się przez: agy login',
    );
  }
}

// 7. Vault metadata ONLY (zero secrets printed!)
const vaultPath = process.env.NEXUS_SECRETS_PATH || path.join(ROOT, '.nexus-secrets.enc.json');
if (!existsSync(vaultPath)) {
  addRow('Vault (.nexus-secrets.enc.json)', 'WARN', 'brak pliku', 'Dodaj klucz w Ustawienia → AI Providers lub ustaw zmienne ENV.');
} else {
  try {
    const raw = JSON.parse(readFileSync(vaultPath, 'utf8'));
    const parts = [];
    for (const p of ['gemini', 'groq', 'openrouter']) {
      const val = raw[p];
      if (Array.isArray(val) && val.length > 0) {
        const tails = val.map((e) => {
          const m = typeof e?.maskedKey === 'string' ? e.maskedKey : '';
          return m.length >= 4 ? `…${m.slice(-4)}` : '…????';
        });
        parts.push(`${p}: ${val.length} (${tails.join(', ')})`);
      } else if (val && typeof val === 'object' && 'data' in val) {
        parts.push(`${p}: 1 (legacy)`);
      }
    }
    addRow(
      'Vault (.nexus-secrets.enc.json)',
      'OK',
      parts.length > 0 ? parts.join(' | ') : 'poprawny JSON (0 kluczy)',
    );
  } catch {
    addRow('Vault (.nexus-secrets.enc.json)', 'BŁĄD', 'uszkodzony JSON', 'Sprawdź uprawnienia lub odtwórz plik sejfu.');
  }
}

// 8. Optional --live checks (Edge Neural TTS + Gemini ping)
if (LIVE) {
  try {
    const { MsEdgeTTS, OUTPUT_FORMAT } = await import('msedge-tts');
    const tts = new MsEdgeTTS();
    await tts.setMetadata('pl-PL-ZofiaNeural', OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream('ok');
    let bytes = 0;
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => resolve(), 3500);
      audioStream.on('data', (c) => { bytes += c.length; if (bytes > 0) { clearTimeout(t); resolve(); } });
      audioStream.on('error', (err) => { clearTimeout(t); reject(err); });
      audioStream.on('end', () => { clearTimeout(t); resolve(); });
    });
    tts.close?.();
    addRow('LIVE: Edge TTS (pl-PL-ZofiaNeural)', bytes > 0 ? 'OK' : 'BŁĄD', bytes > 0 ? `${bytes} B audio` : 'brak danych');
  } catch (err) {
    addRow('LIVE: Edge TTS (pl-PL-ZofiaNeural)', 'BŁĄD', err instanceof Error ? err.message : String(err));
  }

  let geminiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!geminiKey) {
    try {
      const mod = await import('../shared/security/secrets.ts');
      geminiKey = mod.getSecret('gemini') || '';
    } catch { /* tsx/node loader may not execute raw .ts */ }
  }
  if (!geminiKey) {
    addRow('LIVE: Gemini ping', 'WARN', 'brak klucza w ENV/vault', 'Ustaw GEMINI_API_KEY lub uruchom przez: npx tsx scripts/doctor.mjs --live');
  } else {
    const model = 'gemini-4-hydrogen';
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
          body: JSON.stringify({ contents: [{ parts: [{ text: 'ping' }] }], generationConfig: { maxOutputTokens: 4 } }),
          signal: AbortSignal.timeout(6000),
        },
      );
      addRow(`LIVE: Gemini (${model})`, res.ok ? 'OK' : 'BŁĄD', `HTTP ${res.status}`, res.ok ? '' : 'Sprawdź klucz lub limit modelu.');
    } catch (err) {
      addRow(`LIVE: Gemini (${model})`, 'BŁĄD', err instanceof Error ? err.message : String(err));
    }
  }
}

console.log(`\n=== NEXUS Doctor (${Date.now() - startedAt} ms) ===`);
for (const r of rows) {
  const badge = r.status === 'OK' ? '[OK]  ' : r.status === 'BŁĄD' ? '[BŁĄD]' : '[WARN]';
  console.log(`${badge} ${r.name.padEnd(32)} ${r.detail}`);
  if (r.hint) console.log(`       ↳ ${r.hint}`);
}

const hasError = rows.some((r) => r.status === 'BŁĄD');
process.exit(hasError ? 1 : 0);
