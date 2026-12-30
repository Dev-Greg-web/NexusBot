import { spawn, type ChildProcess } from 'node:child_process';
import { killProcessTreeSafe } from '../computer-use/processSpawn.ts';
import type { TtsSpeakResult, WindowsVoiceInfo } from './voiceTypes.ts';

export const DEFAULT_POLISH_VOICE = 'Microsoft Paulina Desktop';

const LIST_VOICES_PS = [
  'Add-Type -AssemblyName System.Speech',
  '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '$list = $s.GetInstalledVoices() | ForEach-Object { $i = $_.VoiceInfo; [PSCustomObject]@{ name = $i.Name; culture = $i.Culture.Name; gender = $i.Gender.ToString(); age = $i.Age.ToString(); description = $i.Description } }',
  '$s.Dispose()',
  '$list | ConvertTo-Json -Compress',
].join('; ');

// Reads text and voice from environment variables — NEVER interpolates user text into PS script.
const SPEAK_PS = [
  'Add-Type -AssemblyName System.Speech',
  '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '$v = $env:NEXUS_TTS_VOICE',
  'if ($v) { try { $s.SelectVoice($v) } catch { $fallback = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like "pl*" } | Select-Object -First 1; if ($fallback) { $s.SelectVoice($fallback.VoiceInfo.Name) } } }',
  'if ($env:NEXUS_TTS_RATE) { try { $s.Rate = [int]$env:NEXUS_TTS_RATE } catch {} }',
  '[Console]::Out.WriteLine("VOICE:" + $s.Voice.Name)',
  '[Console]::Out.WriteLine("STARTED")',
  '[Console]::Out.Flush()',
  '$text = $env:NEXUS_TTS_TEXT',
  'if ($text) { $s.Speak($text) }',
  '$s.Dispose()',
].join('; ');

export interface WindowsTtsOptions {
  voice?: string;
  rate?: number;
  spawnFn?: typeof spawn;
  powershellBin?: string;
}

export function listInstalledWindowsVoices(opts?: {
  spawnFn?: typeof spawn;
  powershellBin?: string;
  timeoutMs?: number;
}): Promise<WindowsVoiceInfo[]> {
  if (process.platform !== 'win32' && !opts?.spawnFn) return Promise.resolve([]);
  const spawnFn = opts?.spawnFn ?? spawn;
  const bin = opts?.powershellBin ?? 'powershell.exe';
  const timeoutMs = opts?.timeoutMs ?? 8000;

  return new Promise((resolve) => {
    let stdout = '';
    let settled = false;
    let child: ChildProcess;
    try {
      child = spawnFn(bin, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', LIST_VOICES_PS], {
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      resolve([]);
      return;
    }

    const done = (voices: WindowsVoiceInfo[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(voices);
    };

    const timer = setTimeout(() => {
      killProcessTreeSafe(child);
      done([]);
    }, timeoutMs);

    child.stdout?.on('data', (d: Buffer | string) => { stdout += d.toString(); });
    child.on('error', () => done([]));
    child.on('close', (code) => {
      if (code !== 0 || !stdout.trim()) {
        done([]);
        return;
      }
      try {
        const parsed = JSON.parse(stdout.trim()) as WindowsVoiceInfo | WindowsVoiceInfo[];
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        done(arr.filter((v) => v && typeof v.name === 'string'));
      } catch {
        done([]);
      }
    });
  });
}

export class LocalWindowsTts {
  private readonly defaultVoice: string;
  private readonly rate: number;
  private readonly spawnFn: typeof spawn;
  private readonly powershellBin: string;
  private activeChild: ChildProcess | null = null;
  private activeInterrupted = false;

  constructor(opts?: WindowsTtsOptions) {
    this.defaultVoice = opts?.voice ?? DEFAULT_POLISH_VOICE;
    this.rate = opts?.rate ?? 0;
    this.spawnFn = opts?.spawnFn ?? spawn;
    this.powershellBin = opts?.powershellBin ?? 'powershell.exe';
  }

  isSpeaking(): boolean {
    return this.activeChild !== null;
  }

  listVoices(): Promise<WindowsVoiceInfo[]> {
    return listInstalledWindowsVoices({ spawnFn: this.spawnFn, powershellBin: this.powershellBin });
  }

  /** Interrupts active speech immediately by killing the PowerShell process tree. */
  interrupt(): boolean {
    if (!this.activeChild) return false;
    this.activeInterrupted = true;
    const child = this.activeChild;
    this.activeChild = null;
    killProcessTreeSafe(child);
    return true;
  }

  speak(
    text: string,
    opts?: { voice?: string; rate?: number; signal?: AbortSignal },
  ): Promise<TtsSpeakResult> {
    const clean = text.trim();
    const requestedVoice = opts?.voice ?? this.defaultVoice;
    if (!clean) {
      return Promise.resolve({ ok: true, voice: requestedVoice, latencyMs: 0, durationMs: 0, interrupted: false });
    }
    if (process.platform !== 'win32' && this.spawnFn === spawn) {
      return Promise.resolve({
        ok: false,
        voice: requestedVoice,
        latencyMs: 0,
        durationMs: 0,
        interrupted: false,
        error: 'Windows SAPI TTS is only supported on win32.',
      });
    }

    this.interrupt();
    const startedAt = performance.now();
    let latencyMs: number | null = null;
    let resolvedVoice = requestedVoice;
    let stderr = '';
    let settled = false;
    this.activeInterrupted = false;

    return new Promise((resolve) => {
      if (opts?.signal?.aborted) {
        resolve({ ok: false, voice: requestedVoice, latencyMs: 0, durationMs: 0, interrupted: true });
        return;
      }

      let child: ChildProcess;
      try {
        child = this.spawnFn(
          this.powershellBin,
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SPEAK_PS],
          {
            windowsHide: true,
            shell: false,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: {
              ...process.env,
              NEXUS_TTS_TEXT: clean,
              NEXUS_TTS_VOICE: requestedVoice,
              NEXUS_TTS_RATE: String(opts?.rate ?? this.rate),
            },
          },
        );
      } catch (err) {
        resolve({
          ok: false,
          voice: requestedVoice,
          latencyMs: 0,
          durationMs: Math.round(performance.now() - startedAt),
          interrupted: false,
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }

      this.activeChild = child;

      const finish = (ok: boolean, error?: string) => {
        if (settled) return;
        settled = true;
        if (this.activeChild === child) this.activeChild = null;
        if (opts?.signal) opts.signal.removeEventListener('abort', onAbort);
        const durationMs = Math.round(performance.now() - startedAt);
        resolve({
          ok: ok && !this.activeInterrupted,
          voice: resolvedVoice,
          latencyMs: latencyMs ?? durationMs,
          durationMs,
          interrupted: this.activeInterrupted,
          error,
        });
      };

      const onAbort = () => {
        this.activeInterrupted = true;
        killProcessTreeSafe(child);
      };

      opts?.signal?.addEventListener('abort', onAbort, { once: true });

      child.stdout?.on('data', (chunk: Buffer | string) => {
        const lines = chunk.toString().split(/\r?\n/);
        for (const line of lines) {
          if (line.startsWith('VOICE:')) {
            resolvedVoice = line.slice(6).trim() || resolvedVoice;
          } else if (line.trim() === 'STARTED' && latencyMs === null) {
            latencyMs = Math.round(performance.now() - startedAt);
          }
        }
      });
      child.stderr?.on('data', (d: Buffer | string) => { stderr += d.toString(); });
      child.on('error', (err: Error) => finish(false, err.message));
      child.on('close', (code) => {
        if (this.activeInterrupted) finish(false);
        else if (code === 0) finish(true);
        else finish(false, stderr.trim() || `PowerShell TTS exited with code ${code}`);
      });
    });
  }
}

export async function benchmarkLocalTts(
  sampleText: string = 'Test głosu lokalnego.',
  voice: string = DEFAULT_POLISH_VOICE,
): Promise<TtsSpeakResult> {
  const tts = new LocalWindowsTts({ voice });
  return tts.speak(sampleText);
}
