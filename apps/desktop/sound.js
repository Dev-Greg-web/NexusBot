let audioCtx = null;

function getCtx() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) audioCtx = new AudioContextClass();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

function playTone(ctx, freq, startOffset, duration, gainVal, type = 'sine') {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
  gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, gainVal), ctx.currentTime + startOffset + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffset + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffset);
  osc.stop(ctx.currentTime + startOffset + duration + 0.02);
}

window.nexusPlaySound = function nexusPlaySound(preset, volume = 0.5) {
  if (preset === 'muted' || volume <= 0) return;
  const ctx = getCtx();
  if (!ctx) return;
  const v = Math.min(0.35, Math.max(0.01, volume * 0.25));

  if (preset === 'nexus-chime') {
    playTone(ctx, 587.33, 0, 0.22, v, 'sine');
    playTone(ctx, 880.0, 0.09, 0.34, v * 0.9, 'triangle');
    playTone(ctx, 1174.66, 0.18, 0.42, v * 0.55, 'sine');
    return;
  }
  if (preset === 'soft-pulse') {
    playTone(ctx, 523.25, 0, 0.28, v * 0.85, 'sine');
    playTone(ctx, 659.25, 0.12, 0.34, v * 0.7, 'sine');
    return;
  }
  if (preset === 'crisp-bell') {
    playTone(ctx, 1046.5, 0, 0.36, v * 0.8, 'sine');
    playTone(ctx, 1567.98, 0.02, 0.22, v * 0.35, 'triangle');
    return;
  }
  if (preset === 'soft-alert') {
    playTone(ctx, 329.63, 0, 0.2, v, 'triangle');
    playTone(ctx, 261.63, 0.15, 0.32, v * 0.9, 'sine');
  }
};
