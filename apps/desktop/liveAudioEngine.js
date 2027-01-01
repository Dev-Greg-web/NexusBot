(function (globalScope) {
  'use strict';

  function floatToPcm16Base64(input, inRate) {
    const ratio = inRate > 16000 ? inRate / 16000 : 1;
    const outLen = Math.floor(input.length / ratio);
    const pcm = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const s = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)] || 0));
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    const bytes = new Uint8Array(pcm.buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function computeRawRms(samples) {
    if (!samples || !samples.length) return 0;
    let sumSq = 0; for (let i = 0; i < samples.length; i++) { const s = samples[i] || 0; sumSq += s * s; }
    return Math.sqrt(sumSq / samples.length);
  }

  function createLiveAudioEngine(opts) {
    const getState = opts.getState, wsSend = opts.wsSend, onLevel = opts.onLevel;
    const onMicChange = opts.onMicChange, onError = opts.onError, onLocalBargeIn = opts.onLocalBargeIn;

    // --- Mic state ---
    let micStream = null, audioCtx = null, micSource = null, processor = null, micMuteGain = null;
    let micOn = false, micStarting = false, micRunId = 0, lastMicFrameAt = 0, micWatchdogTimer = null;
    let bargeFrames = 0;

    // --- MP3 TTS fallback state ---
    let ttsAudio = null, ttsObjectUrl = null, ttsFallbackTimer = null;

    // --- 24 kHz PCM Web Audio API gapless scheduler ---
    let pcmCtx = null, pcmNextTime = 0, pcmActiveSources = new Set();

    function ensurePcmContext(sampleRate) {
      if (!pcmCtx || pcmCtx.state === 'closed') {
        pcmCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: sampleRate || 24000 });
        pcmNextTime = 0;
      }
      if (pcmCtx.state === 'suspended') { void pcmCtx.resume().catch(() => {}); }
      return pcmCtx;
    }

    function stopPcmQueue() {
      for (const src of pcmActiveSources) {
        try { src.onended = null; src.stop(0); src.disconnect(); } catch {}
      }
      pcmActiveSources.clear();
      if (pcmCtx) pcmNextTime = pcmCtx.currentTime;
    }

    function enqueuePcm24k(dataBase64, sampleRate) {
      if (!dataBase64) return;
      const rate = Number(sampleRate) || 24000;
      const ctx = ensurePcmContext(rate);
      const bin = atob(dataBase64);
      const len = bin.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
      const sampleCount = Math.floor(bytes.byteLength / 2);
      if (sampleCount <= 0) return;

      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const audioBuf = ctx.createBuffer(1, sampleCount, rate);
      const channel = audioBuf.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        channel[i] = view.getInt16(i * 2, true) / 32768;
      }

      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime + 0.015, pcmNextTime);
      pcmNextTime = startAt + audioBuf.duration;
      pcmActiveSources.add(src);
      src.onended = () => {
        pcmActiveSources.delete(src);
        try { src.disconnect(); } catch {}
      };
      src.start(startAt);
    }

    function stopMp3Audio() {
      if (ttsFallbackTimer) { clearTimeout(ttsFallbackTimer); ttsFallbackTimer = null; }
      if (ttsAudio) {
        try { ttsAudio.onended = null; ttsAudio.onerror = null; ttsAudio.pause(); ttsAudio.src = ''; } catch {}
        ttsAudio = null;
      }
      if (ttsObjectUrl) {
        try { URL.revokeObjectURL(ttsObjectUrl); } catch {}
        ttsObjectUrl = null;
      }
    }

    function stopAllPlayback() {
      stopMp3Audio();
      stopPcmQueue();
    }

    function playMp3Tts(msg) {
      stopAllPlayback();
      const rawBin = atob(msg.dataBase64);
      const bytes = new Uint8Array(rawBin.length);
      for (let i = 0; i < rawBin.length; i++) bytes[i] = rawBin.charCodeAt(i);
      const blob = new Blob([bytes], { type: msg.mimeType || 'audio/mpeg' });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      ttsAudio = audio;
      ttsObjectUrl = url;
      const notifyEnded = () => {
        if (ttsAudio === audio) stopMp3Audio();
        wsSend({ type: 'tts.ended', playbackId: msg.playbackId });
      };
      audio.onended = notifyEnded;
      audio.onerror = () => notifyEnded();
      audio.play().catch(() => notifyEnded());
      ttsFallbackTimer = setTimeout(notifyEnded, 18000);
    }

    function isPlaying() {
      return ttsAudio !== null || pcmActiveSources.size > 0;
    }

    function stopMic(stopOpts) {
      micRunId++;
      micStarting = false;
      bargeFrames = 0;
      if (micWatchdogTimer) { clearInterval(micWatchdogTimer); micWatchdogTimer = null; }
      if (!micOn && !micStream && !audioCtx) return;
      micOn = false;
      try { processor?.disconnect(); } catch {}
      try { micSource?.disconnect(); } catch {}
      try { micMuteGain?.disconnect(); } catch {}
      try { audioCtx?.close?.(); } catch {}
      try { micStream?.getTracks().forEach((t) => { t.onended = null; t.onmute = null; t.stop(); }); } catch {}
      processor = null; micSource = null; micMuteGain = null; audioCtx = null; micStream = null;
      if (!stopOpts?.silent) wsSend({ type: 'input.audio_flush' });
      onMicChange?.(false);
    }

    async function startMic() {
      if (micOn || micStarting) return;
      if (!navigator.mediaDevices?.getUserMedia) {
        onError?.('MIC', 'Mikrofon niedostępny w tym środowisku.');
        return;
      }
      micStarting = true;
      const runId = ++micRunId;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (runId !== micRunId) { stream.getTracks().forEach((t) => t.stop()); return; }
        const ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
        if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
        const src = ctx.createMediaStreamSource(stream);
        const proc = ctx.createScriptProcessor(2048, 1, 1);
        const mute = ctx.createGain(); mute.gain.value = 0;

        lastMicFrameAt = Date.now();
        const tinyAsr = globalScope.nexusLiveTinyAsr?.createLiveTinyAsr?.() || null;
        let vadChunks = [], preRoll = [], vadSpeaking = false, vadSilenceAt = 0;
        let vadSpeechStartedAt = 0, vadRmsPeak = 0, tinyAsrBusy = false;
        const VAD_LEVEL = 0.11, VAD_HANGOVER_MS = 820, VAD_MIN_MS = 320;
        const PRE_ROLL_FRAMES = Math.max(2, Math.ceil((0.38 * ctx.sampleRate) / 2048));

        const fallbackToBackendWhisper = (merged) => {
          wsSend({ type: 'input.audio_pcm', dataBase64: floatToPcm16Base64(merged, ctx.sampleRate), sampleRate: 16000 });
          wsSend({ type: 'input.audio_flush' });
        };

        const flushTinyAsrSegment = async (durMs, peakRms) => {
          if (tinyAsrBusy || !vadChunks.length || !tinyAsr) return;
          const totalLen = vadChunks.reduce((a, b) => a + b.length, 0);
          const merged = new Float32Array(totalLen);
          let off = 0; for (const c of vadChunks) { merged.set(c, off); off += c.length; }
          vadChunks = [];
          tinyAsrBusy = true;
          try {
            const text = await tinyAsr.transcribeFloat32(merged, getState().activeSttLanguage, ctx.sampleRate);
            const clean = (text || '').trim();
            if (clean) {
              wsSend({ type: 'input.text', text: clean });
            } else if (peakRms >= 0.05 && durMs >= 450) {
              fallbackToBackendWhisper(merged);
            }
          } catch {
            fallbackToBackendWhisper(merged);
          } finally { tinyAsrBusy = false; }
        };

        proc.onaudioprocess = (ev) => {
          if (!micOn || runId !== micRunId) return;
          lastMicFrameAt = Date.now();
          const data = ev.inputBuffer.getChannelData(0);
          const rawRms = computeRawRms(data);
          const level = globalScope.nexusSkydiveState.computeAudioLevel(data);
          onLevel?.(level);
          const st = getState();
          const isGemini = st.conversationMode === 'gemini_live_1' || st.conversationMode === 'gemini_live_duplex_1';

          // Always-on 0 ms local voice barge-in (RMS >= 0.022, 3 frames in a row — robust under AEC ducking)
          if (!isGemini && (isPlaying() || st.mode === 'SPEAKING' || st.mode === 'THINKING')) {
            if (rawRms >= 0.022) {
              bargeFrames++;
              if (bargeFrames >= 3) {
                bargeFrames = 0;
                stopAllPlayback();
                onLocalBargeIn?.('voice_barge_in');
                if (st.activeSttEngine === 'tinyasr' && tinyAsr) {
                  vadSpeaking = true; vadSpeechStartedAt = Date.now(); vadRmsPeak = rawRms;
                  vadChunks = preRoll.slice(); preRoll = []; vadSilenceAt = 0;
                  vadChunks.push(new Float32Array(data));
                }
              }
            } else {
              bargeFrames = 0;
            }
          } else {
            bargeFrames = 0;
          }

          if (isGemini) {
            wsSend({ type: 'input.audio_pcm', dataBase64: floatToPcm16Base64(data, ctx.sampleRate), sampleRate: 16000 });
            return;
          }

          if (st.activeSttEngine === 'tinyasr' && tinyAsr) {
            const now = Date.now();
            const frameCopy = new Float32Array(data);
            if (st.mode === 'SPEAKING' && !vadSpeaking) {
              preRoll.push(frameCopy);
              if (preRoll.length > PRE_ROLL_FRAMES) preRoll.shift();
              return;
            }
            if (level >= VAD_LEVEL) {
              if (!vadSpeaking) {
                vadSpeaking = true; vadSpeechStartedAt = now; vadRmsPeak = rawRms;
                vadChunks = preRoll.slice(); preRoll = [];
              }
              if (rawRms > vadRmsPeak) vadRmsPeak = rawRms;
              vadSilenceAt = 0;
              vadChunks.push(frameCopy);
            } else if (vadSpeaking) {
              vadChunks.push(frameCopy);
              if (!vadSilenceAt) vadSilenceAt = now;
              if (now - vadSilenceAt >= VAD_HANGOVER_MS) {
                const dur = now - vadSpeechStartedAt;
                const peak = vadRmsPeak;
                vadSpeaking = false; vadSilenceAt = 0; vadRmsPeak = 0;
                if (dur >= VAD_MIN_MS) void flushTinyAsrSegment(dur, peak);
                else vadChunks = [];
              }
            } else {
              preRoll.push(frameCopy);
              if (preRoll.length > PRE_ROLL_FRAMES) preRoll.shift();
            }
            return;
          }

          wsSend({ type: 'input.audio_pcm', dataBase64: floatToPcm16Base64(data, ctx.sampleRate), sampleRate: 16000 });
        };

        const recoverMic = () => {
          if (!micOn || runId !== micRunId) return;
          stopMic({ silent: true });
          setTimeout(() => { if (getState().sessionState === 'ACTIVE') void startMic(); }, 600);
        };
        ctx.onstatechange = () => { if (micOn && runId === micRunId && ctx.state === 'suspended') void ctx.resume().catch(recoverMic); };
        for (const track of stream.getTracks()) track.onended = recoverMic;

        src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
        micStream = stream; audioCtx = ctx; micSource = src; processor = proc; micMuteGain = mute; micOn = true;
        micWatchdogTimer = setInterval(() => {
          if (!micOn || runId !== micRunId) return;
          if (ctx.state === 'suspended') { void ctx.resume().catch(recoverMic); return; }
          if (Date.now() - lastMicFrameAt > 3000) recoverMic();
        }, 2000);
        onMicChange?.(true);
      } catch (err) {
        if (runId === micRunId) onError?.('MIC', `Brak dostępu do mikrofonu: ${err?.message || 'odmowa uprawnień'}`);
      } finally {
        if (runId === micRunId) micStarting = false;
      }
    }

    return { isMicOn: () => micOn, isPlaying, startMic, stopMic, playMp3Tts, enqueuePcm24k, stopAllPlayback };
  }
  globalScope.nexusLiveAudioEngine = { createLiveAudioEngine, floatToPcm16Base64 };
})(typeof window !== 'undefined' ? window : globalThis);
