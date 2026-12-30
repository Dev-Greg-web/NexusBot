(function () {
  const api = window.nexusLive;
  const $ = (id) => document.getElementById(id);
  const store = window.nexusSkydiveState.createSkydiveStore({ maxCards: 6 });

  const els = {
    stage: $('sk-stage'), hoverZone: $('sk-hover-zone'), mascot: $('sk-mascot'),
    more: $('sk-more'), close: $('sk-close'), cards: $('sk-cards'), drawer: $('sk-drawer'),
    wsBadge: $('ws-badge'), btnRetry: $('btn-retry'), btnToggle: $('btn-toggle-session'),
    costPolicy: $('cost-policy'), provider: $('provider-badge'), spend: $('spend-badge'),
    warning: $('gemini-warning'), btnGeminiConfirm: $('btn-gemini-confirm'),
    btnGeminiCancel: $('btn-gemini-cancel'), textForm: $('text-form'), textInput: $('text-input'),
    btnMic: $('btn-mic'), btnBargeIn: $('btn-barge-in'), visionMode: $('vision-mode'),
    btnCapture: $('btn-capture'), btnPrivacy: $('btn-privacy'), consent: $('consent-checkbox'),
    btnHandoff: $('btn-handoff'), btnStopAi: $('btn-stop-ai'), btnReclaim: $('btn-reclaim'),
    btnVoiceLock: $('btn-voice-lock'), btnVoiceEnroll: $('btn-voice-enroll'),
    btnVoiceClear: $('btn-voice-clear'), voiceLockScore: $('voice-lock-score'),
  };

  const WS_LABELS = {
    connecting: 'WS CONNECTING', ws_connected: 'WS CONNECTED',
    ws_reconnecting: 'WS RECONNECTING', ipc_fallback: 'IPC FALLBACK', disconnected: 'DISCONNECTED',
  };

  if (window.nexusSkydiveMascot?.renderMascotHtml) {
    els.mascot.innerHTML = window.nexusSkydiveMascot.renderMascotHtml();
  }

  function playEnterSpin() {
    const media = els.mascot.querySelector('.sk-mascot-media');
    if (!media) return;
    media.classList.remove('is-entering');
    void media.offsetWidth;
    media.classList.add('is-entering');
    media.addEventListener('animationend', () => media.classList.remove('is-entering'), { once: true });
  }

  let micStream = null, audioCtx = null, micSource = null, processor = null, micMuteGain = null;
  let micOn = false, micStarting = false, micRunId = 0, lastMicFrameAt = 0, micWatchdogTimer = null;
  let ttsAudio = null;
  let ttsObjectUrl = null;
  let ttsFallbackTimer = null;
  function stopTtsAudio() {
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
  let pendingPolicy = null, drawerOpen = false, isInteractive = false, exitTimer = null;
  let renderedCardCount = 0;
  const dismissedCardIds = new Set();

  const wsClient = window.nexusSkydiveWs.createSkydiveWsClient({
    getWsInfo: () => api?.getWsInfo?.(),
    onEvent: handleEvent,
    onStatus: (status) => {
      if (els.wsBadge) {
        els.wsBadge.dataset.status = status;
        els.wsBadge.textContent = WS_LABELS[status] || status.toUpperCase();
      }
      if (status === 'ws_connected') {
        wsClient.send({ type: 'session.start', config: { costPolicyMode: els.costPolicy.value, visionMode: els.visionMode.value } });
      }
    },
  });

  function setInteractive(next) {
    if (isInteractive === next) return;
    isInteractive = next;
    void api?.setInteractive?.(next);
  }

  function syncWindowHeight() {
    const base = 122;
    const drawerH = drawerOpen ? Math.min(320, Math.max(210, els.drawer.scrollHeight || 256)) : 0;
    const cardsVisible = store.getState().cards.filter((c) => !dismissedCardIds.has(c.id)).length;
    const cardsH = cardsVisible > 0 ? Math.min(220, cardsVisible * 48 + 12) : 0;
    void api?.setHeight?.(base + drawerH + cardsH);
  }

  function setDrawerOpen(open) {
    drawerOpen = Boolean(open);
    els.drawer.classList.toggle('hidden', !drawerOpen);
    els.hoverZone.classList.toggle('is-menu-open', drawerOpen);
    els.more.setAttribute('aria-expanded', String(drawerOpen));
    if (drawerOpen) setInteractive(true);
    syncWindowHeight();
  }

  function renderCards(cards) {
    const visible = cards.filter((c) => !dismissedCardIds.has(c.id));
    const frag = document.createDocumentFragment();
    visible.forEach((card, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'sk-card-sep'; sep.setAttribute('aria-hidden', 'true'); sep.textContent = '▶';
        frag.appendChild(sep);
      }
      const div = document.createElement('div');
      const roleCls = card.role === 'user' ? 'sk-card-user' : card.kind === 'error' ? 'sk-card-error' : card.role === 'system' ? 'sk-card-system' : '';
      div.className = `sk-card ${roleCls}`.trim();
      div.textContent = card.text;
      const x = document.createElement('button');
      x.type = 'button'; x.className = 'sk-card-close'; x.textContent = '×';
      x.setAttribute('aria-label', 'Zamknij komunikat');
      x.addEventListener('click', (e) => {
        e.stopPropagation(); dismissedCardIds.add(card.id); render(store.getState());
      });
      div.appendChild(x);
      frag.appendChild(div);
    });
    els.cards.innerHTML = '';
    els.cards.appendChild(frag);
    if (visible.length !== renderedCardCount) {
      renderedCardCount = visible.length;
      if (visible.length > 0) els.cards.scrollTop = els.cards.scrollHeight;
      syncWindowHeight();
    }
  }

  function render(st) {
    els.stage.dataset.mode = st.mode;
    els.stage.style.setProperty('--sk-audio-level', st.audioLevel.toFixed(3));
    els.provider.textContent = `${st.provider} / ${st.model}`;
    els.spend.textContent = `$${Number(st.estimatedSpendUsd || 0).toFixed(2)}`;
    els.costPolicy.value = st.costPolicyMode || 'FREE_ONLY';
    els.visionMode.value = st.visionMode || 'on_demand';
    els.btnPrivacy.textContent = `Privacy: ${st.privacyPaused ? 'ON' : 'OFF'}`;
    els.btnPrivacy.classList.toggle('is-on', st.privacyPaused);
    els.btnPrivacy.setAttribute('aria-pressed', String(st.privacyPaused));
    els.consent.checked = Boolean(st.desktopConsentGranted);
    els.btnRetry.classList.toggle('hidden', st.sessionState !== 'ERROR');
    els.btnToggle.textContent = st.sessionState === 'ACTIVE' || st.sessionState === 'CONNECTING' ? 'Stop' : 'Start';
    window.nexusSkydiveMascot?.bindOptionalGif?.(els.mascot, st.mode);
    renderCards(st.cards);
  }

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

  function stopMic(opts) {
    micRunId++;
    micStarting = false;
    if (micWatchdogTimer) { clearInterval(micWatchdogTimer); micWatchdogTimer = null; }
    if (!micOn && !micStream && !audioCtx) return;
    micOn = false;
    try { processor?.disconnect(); } catch {}
    try { micSource?.disconnect(); } catch {}
    try { micMuteGain?.disconnect(); } catch {}
    try { audioCtx?.close?.(); } catch {}
    try { micStream?.getTracks().forEach((t) => { t.onended = null; t.onmute = null; t.stop(); }); } catch {}
    processor = null; micSource = null; micMuteGain = null; audioCtx = null; micStream = null;
    if (!opts?.silent) wsClient.send({ type: 'input.audio_flush' });
    els.btnMic.textContent = 'Mikrofon: OFF'; els.btnMic.classList.remove('is-on');
    els.btnMic.setAttribute('aria-pressed', 'false');
    els.stage.style.setProperty('--sk-audio-level', '0');
    render(store.setMicState(false, 0));
  }

  async function startMic() {
    if (micOn || micStarting) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      handleEvent({ type: 'error', code: 'MIC', message: 'Mikrofon niedostępny w tym środowisku.' });
      return;
    }
    micStarting = true;
    const runId = ++micRunId;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (runId !== micRunId) { stream.getTracks().forEach((t) => t.stop()); return; }
      const ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
      if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(2048, 1, 1);
      const mute = ctx.createGain(); mute.gain.value = 0;

      lastMicFrameAt = Date.now();
      proc.onaudioprocess = (ev) => {
        if (!micOn || runId !== micRunId) return;
        lastMicFrameAt = Date.now();
        const data = ev.inputBuffer.getChannelData(0);
        const level = window.nexusSkydiveState.computeAudioLevel(data);
        store.setAudioLevel(level);
        els.stage.style.setProperty('--sk-audio-level', level.toFixed(3));
        wsClient.send({ type: 'input.audio_pcm', dataBase64: floatToPcm16Base64(data, ctx.sampleRate), sampleRate: 16000 });
      };

      const recoverMic = () => {
        if (!micOn || runId !== micRunId) return;
        stopMic({ silent: true });
        setTimeout(() => { if (store.getState().sessionState === 'ACTIVE') void startMic(); }, 600);
      };
      ctx.onstatechange = () => {
        if (micOn && runId === micRunId && ctx.state === 'suspended') void ctx.resume().catch(recoverMic);
      };
      for (const track of stream.getTracks()) {
        track.onended = recoverMic;
      }

      src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
      micStream = stream; audioCtx = ctx; micSource = src; processor = proc; micMuteGain = mute; micOn = true;
      micWatchdogTimer = setInterval(() => {
        if (!micOn || runId !== micRunId) return;
        if (ctx.state === 'suspended') { void ctx.resume().catch(recoverMic); return; }
        if (Date.now() - lastMicFrameAt > 3000) recoverMic();
      }, 2000);

      els.btnMic.textContent = 'Mikrofon: ON'; els.btnMic.classList.add('is-on');
      els.btnMic.setAttribute('aria-pressed', 'true');
      render(store.setMicState(true, 0));
    } catch (err) {
      if (runId === micRunId) handleEvent({ type: 'error', code: 'MIC', message: `Brak dostępu do mikrofonu: ${err?.message || 'odmowa uprawnień'}` });
    } finally {
      if (runId === micRunId) micStarting = false;
    }
  }

  function handleEvent(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'skydive.enter') {
      if (exitTimer) { clearTimeout(exitTimer); exitTimer = null; }
      els.stage.classList.remove('is-exiting');
      setDrawerOpen(false);
      requestAnimationFrame(() => {
        els.stage.classList.add('is-entered');
        playEnterSpin();
      });
      syncWindowHeight();
      void wsClient.connect();
      void startMic();
      return;
    }
    if (msg.type === 'voice_lock.status' && msg.status) {
      const vl = msg.status;
      if (els.btnVoiceLock) {
        els.btnVoiceLock.textContent = `Voice Lock: ${vl.enabled ? 'ON' : 'OFF'}`;
        els.btnVoiceLock.classList.toggle('is-on', Boolean(vl.enabled));
        els.btnVoiceLock.setAttribute('aria-pressed', String(Boolean(vl.enabled)));
      }
      if (els.voiceLockScore) {
        els.voiceLockScore.textContent = `score: ${typeof vl.lastScore === 'number' ? vl.lastScore.toFixed(2) : '—'}`;
      }
      return;
    }
    if (msg.type === 'tts.stop') { stopTtsAudio(); return; }
    if (msg.type === 'tts.audio' && msg.dataBase64) {
      stopTtsAudio();
      const rawBin = atob(msg.dataBase64);
      const bytes = new Uint8Array(rawBin.length);
      for (let i = 0; i < rawBin.length; i++) bytes[i] = rawBin.charCodeAt(i);
      const blob = new Blob([bytes], { type: msg.mimeType || 'audio/mpeg' });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      ttsAudio = audio;
      ttsObjectUrl = url;
      const notifyEnded = () => {
        if (ttsAudio === audio) stopTtsAudio();
        wsClient.send({ type: 'tts.ended', playbackId: msg.playbackId });
      };
      audio.onended = notifyEnded;
      audio.onerror = (err) => {
        console.error('[nexus-live] tts audio error:', err);
        notifyEnded();
      };
      audio.play().catch((err) => {
        console.error('[nexus-live] tts audio.play() failed:', err?.message || err);
        notifyEnded();
      });
      ttsFallbackTimer = setTimeout(notifyEnded, 20_000);
      return;
    }
    render(store.applyEvent(msg));
  }

  function collapseToDock(opts) {
    if (exitTimer) return;
    setDrawerOpen(false);
    stopMic();
    stopTtsAudio();
    if (opts?.stopSession !== false) {
      if (!wsClient.send({ type: 'session.stop', reason: opts?.reason || 'widget_closed' })) {
        void api?.stopSession?.(opts?.reason || 'widget_closed');
      }
    }
    wsClient.pause();
    els.stage.classList.remove('is-entered');
    els.stage.classList.add('is-exiting');
    setInteractive(false);
    exitTimer = setTimeout(() => { exitTimer = null; void api?.hideWindow?.(); }, 200);
  }

  const wsSend = (payload) => wsClient.send(payload);
  els.hoverZone.addEventListener('pointerenter', () => setInteractive(true));
  document.addEventListener('pointermove', (e) => setInteractive(Boolean(e.target?.closest?.('.sk-interactive'))));
  document.addEventListener('pointerleave', () => setInteractive(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawerOpen) setDrawerOpen(false); });

  // Mascot click interrupts speaking TTS immediately (0 ms local stop), or starts mic if off
  els.mascot.addEventListener('click', () => {
    if (store.getState().mode === 'SPEAKING' || ttsAudio !== null) {
      stopTtsAudio();
      wsSend({ type: 'barge_in', reason: 'mascot_click' });
      return;
    }
    if (!micOn) void startMic();
  });
  els.more.addEventListener('click', (e) => { e.stopPropagation(); setDrawerOpen(!drawerOpen); });
  els.close.addEventListener('click', (e) => { e.stopPropagation(); collapseToDock(); });

  const applyCostPolicy = async (mode, extra) => {
    const patch = { costPolicyMode: mode, ...(extra || {}) };
    if (!wsSend({ type: 'session.config', patch })) await api?.updateConfig?.(patch);
  };
  els.btnToggle.addEventListener('click', async () => {
    const st = store.getState();
    if (st.sessionState === 'ACTIVE' || st.sessionState === 'CONNECTING') {
      collapseToDock({ reason: 'user_toggle' });
    } else {
      void wsClient.connect();
      await api?.startSession?.({ costPolicyMode: els.costPolicy.value, visionMode: els.visionMode.value });
      void startMic();
    }
  });
  els.btnRetry.addEventListener('click', async () => {
    void wsClient.connect();
    await api?.startSession?.({ costPolicyMode: els.costPolicy.value, visionMode: els.visionMode.value, retry: true });
    void startMic();
  });
  els.costPolicy.addEventListener('change', () => {
    const mode = els.costPolicy.value;
    if (mode === 'HYBRID' || mode === 'PAID_ALLOWED') { pendingPolicy = mode; els.warning.classList.remove('hidden'); syncWindowHeight(); return; }
    els.warning.classList.add('hidden'); syncWindowHeight();
    void applyCostPolicy('FREE_ONLY', { paidApiEnabled: false, geminiLiveOptIn: false, geminiLiveWarningAccepted: false });
  });
  els.btnGeminiConfirm.addEventListener('click', async () => {
    const mode = pendingPolicy || 'HYBRID'; pendingPolicy = null; els.warning.classList.add('hidden'); syncWindowHeight();
    await applyCostPolicy(mode, { paidApiEnabled: true, geminiLiveOptIn: true, geminiLiveWarningAccepted: true });
  });
  els.btnGeminiCancel.addEventListener('click', () => {
    pendingPolicy = null; els.costPolicy.value = 'FREE_ONLY'; els.warning.classList.add('hidden'); syncWindowHeight();
  });
  els.textForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = els.textInput.value.trim(); if (!text) return;
    els.textInput.value = '';
    handleEvent({ type: 'transcript', entry: { role: 'user', source: 'text', text } });
    if (!wsSend({ type: 'input.text', text })) await api?.sendText?.(text);
  });
  els.btnMic.addEventListener('click', () => (micOn ? stopMic() : void startMic()));
  els.btnBargeIn.addEventListener('click', async () => { if (!wsSend({ type: 'barge_in', reason: 'user_button' })) await api?.bargeIn?.('user_button'); });
  els.visionMode.addEventListener('change', async () => {
    const patch = { visionMode: els.visionMode.value };
    if (!wsSend({ type: 'session.config', patch })) await api?.updateConfig?.(patch);
  });
  els.btnCapture.addEventListener('click', async () => { if (!wsSend({ type: 'vision.capture', reason: 'manual' })) await api?.captureVision?.('manual'); });
  els.btnPrivacy.addEventListener('click', async () => {
    const next = !store.getState().privacyPaused;
    if (!wsSend({ type: 'vision.privacy', paused: next })) await api?.setPrivacyPaused?.(next);
  });
  els.consent.addEventListener('change', async () => {
    const granted = Boolean(els.consent.checked);
    if (!wsSend({ type: 'consent.set', granted })) await api?.setConsent?.(granted);
  });
  els.btnHandoff.addEventListener('click', async () => {
    const prompt = els.textInput.value.trim() || 'Kontynuuj bieżące zadanie z NEXUS LIVE.';
    if (!wsSend({ type: 'handoff.to_orchestrator', prompt })) await api?.handoffToOrchestrator?.({ prompt });
  });
  els.btnStopAi.addEventListener('click', async () => {
    stopMic();
    stopTtsAudio();
    if (!wsSend({ type: 'emergency_stop', reason: 'live_ui_stop' })) await api?.emergencyStop?.('live_ui_stop');
  });
  els.btnReclaim.addEventListener('click', async () => {
    if (!wsSend({ type: 'reclaim_control', reason: 'live_ui_reclaim' })) await api?.reclaimControl?.('live_ui_reclaim');
  });
  els.btnVoiceLock?.addEventListener('click', () => {
    const currentlyOn = els.btnVoiceLock.getAttribute('aria-pressed') === 'true';
    wsSend({ type: 'session.config', patch: { voiceLockEnabled: !currentlyOn } });
  });
  els.btnVoiceEnroll?.addEventListener('click', () => {
    wsSend({ type: 'voice_lock.enroll_start' });
  });
  els.btnVoiceClear?.addEventListener('click', () => {
    wsSend({ type: 'voice_lock.clear' });
  });

  const unsub = api?.onEvent?.(handleEvent);
  window.addEventListener('beforeunload', () => {
    if (exitTimer) clearTimeout(exitTimer);
    unsub?.(); stopMic(); wsClient.dispose();
  });

  render(store.getState());
  setInteractive(false);
  requestAnimationFrame(() => {
    els.stage.classList.add('is-entered');
    playEnterSpin();
  });
  void wsClient.connect();
  void startMic();
})();
