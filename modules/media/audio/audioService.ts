import { resolvePythonBin } from '../../../shared/utils/pythonBin.ts';
import { execFile, execFileSync } from 'node:child_process';
import { buildSanitizedProcessEnv } from '../../../shared/security/processEnv.ts';
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ComputerToolResult } from '../../../shared/contracts/computerUseTypes.ts';
import { killSwitch } from '../../../shared/security/killSwitch.ts';
import { validateApprovedPath } from '../../computer-use/localFileService.ts';
import { validateToolArgs } from '../../computer-use/toolSchemaValidator.ts';
import { probeMediaFile } from '../video/mediaProbe.ts';
import { AUDIO_TOOLS } from './audioTools.ts';

const execFileAsync = promisify(execFile);

export interface AudioCapabilitySnapshot {
  available: boolean;
  ttsAvailable: boolean;
  transcriptionAvailable: boolean;
  capabilities: string[];
  detail: string;
}

let cachedAudio: { at: number; snap: AudioCapabilitySnapshot } | null = null;

export function getAudioCapabilitySnapshot(): AudioCapabilitySnapshot {
  const now = Date.now();
  if (cachedAudio && now - cachedAudio.at < 30_000) return cachedAudio.snap;

  let ttsAvailable = false;
  try {
    execFileSync(resolvePythonBin(), ['-c', 'import edge_tts'], { stdio: 'ignore', timeout: 5000, windowsHide: true });
    ttsAvailable = true;
  } catch {
    ttsAvailable = false;
  }
  const snap: AudioCapabilitySnapshot = {
    available: ttsAvailable,
    ttsAvailable,
    transcriptionAvailable: false,
    capabilities: ttsAvailable ? ['tts_edge'] : [],
    detail: ttsAvailable
      ? 'Local edge_tts neural TTS is available (requires internet access to Microsoft Edge TTS endpoint). Transcription (STT) and audio editing engines are unavailable.'
      : 'No audio generation, TTS, or transcription engine is installed.',
  };
  cachedAudio = { at: now, snap };
  return snap;
}

export async function executeAudioTool(
  toolName: string,
  args: Record<string, unknown>,
  opts: { approvedDirs: string[]; allowAllUserDirs?: boolean; signal?: AbortSignal },
): Promise<ComputerToolResult> {
  const started = Date.now();
  const base = { toolName, source: 'local_fs' as const };
  try {
    killSwitch.assertAuthorized();
    if (toolName !== 'audio_tts_speak') {
      return { ...base, ok: false, status: 'error', text: '', error: `Unknown audio tool: ${toolName}`, verified: false, durationMs: Date.now() - started };
    }
    const schema = AUDIO_TOOLS[0].inputSchema;
    const check = validateToolArgs(schema, args);
    if (!check.valid) {
      return { ...base, ok: false, status: 'error', text: '', error: `Invalid arguments: ${check.errors.join(' ')}`, verified: false, durationMs: Date.now() - started };
    }
    const text = String(args.text ?? '').trim();
    if (!text || text.length > 4000) {
      return { ...base, ok: false, status: 'error', text: '', error: 'text must be 1–4000 characters.', verified: false, durationMs: Date.now() - started };
    }
    const resolved = validateApprovedPath(String(args.outputPath ?? ''), opts.approvedDirs, { allowAllUserDirs: opts.allowAllUserDirs });
    if (path.extname(resolved).toLowerCase() !== '.mp3') {
      return { ...base, ok: false, status: 'error', text: '', error: 'outputPath must end with .mp3.', verified: false, durationMs: Date.now() - started };
    }
    if (existsSync(resolved) && args.overwrite !== true) {
      return { ...base, ok: false, status: 'blocked', text: '', error: `Refusing to overwrite existing file "${resolved}". Pass overwrite: true to replace it.`, verified: false, durationMs: Date.now() - started };
    }

    const voice = typeof args.voice === 'string' && /^[a-zA-Z0-9-]+$/.test(args.voice.trim())
      ? args.voice.trim()
      : 'pl-PL-ZofiaNeural';
    const rate = typeof args.rate === 'string' && /^[+-]\d{1,3}%$/.test(args.rate.trim())
      ? args.rate.trim()
      : undefined;

    mkdirSync(path.dirname(resolved), { recursive: true });
    const tmpOut = path.join(path.dirname(resolved), `.nexus-tts-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.mp3`);
    const cliArgs = ['-m', 'edge_tts', '--voice', voice, '--text', text, '--write-media', tmpOut];
    if (rate) cliArgs.push('--rate', rate);

    try {
      await execFileAsync(resolvePythonBin(), cliArgs, {
        timeout: 30_000,
        windowsHide: true,
        signal: opts.signal,
        env: buildSanitizedProcessEnv({ PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }),
      });
      if (!existsSync(tmpOut) || statSync(tmpOut).size === 0) {
        return { ...base, ok: false, status: 'error', text: '', error: 'edge_tts completed without creating a non-empty MP3 file.', verified: false, durationMs: Date.now() - started };
      }
      renameSync(tmpOut, resolved);
      const probe = await probeMediaFile(resolved, opts.signal);
      const valid = probe.exists && !probe.error && probe.hasAudio && (probe.durationSec ?? 0) > 0;
      return {
        ...base,
        ok: valid,
        status: valid ? 'verified' : 'error',
        text: valid
          ? `Synthesized speech at "${resolved}" (voice: ${voice}, duration: ${probe.durationSec}s, bytes: ${statSync(resolved).size}).`
          : `TTS file failed ffprobe verification: ${probe.error ?? 'missing audio stream or zero duration'}`,
        raw: { outputPath: resolved, voice, bytes: statSync(resolved).size, probe },
        error: valid ? undefined : probe.error ?? 'Audio verification failed.',
        verified: valid,
        durationMs: Date.now() - started,
      };
    } finally {
      try { rmSync(tmpOut, { force: true }); } catch { /* ignore */ }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ...base, ok: false, status: /Emergency Stop/i.test(msg) ? 'blocked' : 'error', text: '', error: msg, verified: false, durationMs: Date.now() - started };
  }
}
