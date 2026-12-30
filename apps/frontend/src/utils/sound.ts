let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    try {
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  offsetSec: number,
  durationSec: number,
  volume: number,
  type: OscillatorType = 'sine',
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const start = ctx.currentTime + offsetSec;
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, volume), start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + durationSec + 0.02);
}

/** Plays a subtle two-tone chime once when an agent finishes working. */
export function playCompletionChime(volume = 0.45): void {
  const ctx = getAudioContext();
  if (!ctx || volume <= 0) return;
  const v = Math.min(0.22, Math.max(0.01, volume * 0.18));
  try {
    playTone(ctx, 587.33, 0, 0.22, v, 'sine');
    playTone(ctx, 880.0, 0.09, 0.34, v * 0.9, 'triangle');
  } catch {
    // Ignore autoplay or audio device errors
  }
}
