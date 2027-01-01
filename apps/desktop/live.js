(function () {
  const api = window.nexusLive;
  const $ = (id) => document.getElementById(id);
  const store = window.nexusSkydiveState.createSkydiveStore({ maxCards: 6 });

  const els = {
    stage: $('sk-stage'), hoverZone: $('sk-hover-zone'), mascot: $('sk-mascot'),
    more: $('sk-more'), close: $('sk-close'), cards: $('sk-cards'), drawer: $('sk-drawer'),
    statusLabel: $('sk-status-label'), liveMode: $('live-mode'),
    wsBadge: $('ws-badge'), btnRetry: $('btn-retry'), btnToggle: $('btn-toggle-session'),
    costPolicy: $('cost-policy'), provider: $('provider-badge'), spend: $('spend-badge'),
    engineBadge: $('engine-badge'), handoffTaskBadge: $('handoff-task-badge'),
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

  let pendingPolicy = null, drawerOpen = false, isInteractive = false, exitTimer = null;
  let renderedCardCount = 0;
  let statusDetailOverride = '';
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
        const mode = els.liveMode?.value || 'local';
        wsClient.send({
          type: 'session.start',
          config: {
            costPolicyMode: els.costPolicy.value,
            visionMode: els.visionMode.value,
            conversationMode: mode,
            geminiLiveOptIn: mode !== 'local',
          },
        });
      }
    },
  });

  const wsSend = (payload) => wsClient.send(payload);

  function triggerBargeIn(reason) {
    audioEngine.stopAllPlayback();
    statusDetailOverride = 'Słucham…';
    if (els.statusLabel) els.statusLabel.textContent = statusDetailOverride;
    if (!wsSend({ type: 'barge_in', reason })) void api?.bargeIn?.(reason);
  }

  const audioEngine = window.nexusLiveAudioEngine.createLiveAudioEngine({
    getState: () => store.getState(),
    wsSend,
    onLevel: (level) => {
      store.setAudioLevel(level);
      els.stage.style.setProperty('--sk-audio-level', level.toFixed(3));
    },
    onMicChange: (on) => {
      els.btnMic.textContent = on ? 'Mikrofon: ON' : 'Mikrofon: OFF';
      els.btnMic.classList.toggle('is-on', on);
      els.btnMic.setAttribute('aria-pressed', String(on));
      if (!on) els.stage.style.setProperty('--sk-audio-level', '0');
      render(store.setMicState(on, 0));
    },
    onError: (code, message) => handleEvent({ type: 'error', code, message }),
    onLocalBargeIn: (reason) => triggerBargeIn(reason),
  });

  function setInteractive(next) {
    if (isInteractive === next) return;
    isInteractive = next;
    void api?.setInteractive?.(next);
  }

  function syncWindowHeight() {
    const base = 136;
    const drawerH = drawerOpen ? Math.min(340, Math.max(220, els.drawer.scrollHeight || 276)) : 0;
    const cardsVisible = store.getState().cards.filter((c) => !dismissedCardIds.has(c.id)).length;
    const cardsH = cardsVisible > 0 ? Math.min(280, Math.max(56, (els.cards.scrollHeight || 0) + 18)) : 0;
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
    const visibleCount = window.nexusLiveViewHelpers.renderCardsToContainer(
      els.cards, cards, dismissedCardIds, (id) => { dismissedCardIds.add(id); render(store.getState()); },
    );
    if (visibleCount !== renderedCardCount) {
      renderedCardCount = visibleCount;
      if (visibleCount > 0) els.cards.scrollTop = els.cards.scrollHeight;
      requestAnimationFrame(() => syncWindowHeight());
    }
  }

  function render(st) {
    els.stage.dataset.mode = st.mode;
    els.stage.style.setProperty('--sk-audio-level', st.audioLevel.toFixed(3));
    if (els.statusLabel) els.statusLabel.textContent = statusDetailOverride || (st.mode === 'SPEAKING' ? 'Mówię (kliknij lub mów, aby przerwać)' : st.label);
    if (els.liveMode && st.conversationMode) els.liveMode.value = st.conversationMode;
    els.provider.textContent = `${st.provider} / ${st.model}`;
    els.spend.textContent = `$${Number(st.estimatedSpendUsd || 0).toFixed(2)}`;
    if (els.engineBadge) els.engineBadge.textContent = window.nexusLiveViewHelpers.formatEngineBadge(st);
    if (els.handoffTaskBadge) {
      els.handoffTaskBadge.textContent = st.activeHandoffTaskId ? `#${String(st.activeHandoffTaskId).slice(0, 12)}` : '';
      els.handoffTaskBadge.classList.toggle('hidden', !st.activeHandoffTaskId);
    }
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

  function handleEvent(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'skydive.enter') {
      if (exitTimer) { clearTimeout(exitTimer); exitTimer = null; }
      els.stage.classList.remove('is-exiting');
      setDrawerOpen(false);
      requestAnimationFrame(() => { els.stage.classList.add('is-entered'); playEnterSpin(); });
      syncWindowHeight();
      void wsClient.connect();
      void audioEngine.startMic();
      return;
    }
    if (msg.type === 'status.detail') {
      statusDetailOverride = msg.detail || '';
      if (els.statusLabel) els.statusLabel.textContent = statusDetailOverride || store.getState().label;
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
    if (msg.type === 'hotkey.barge_in') { triggerBargeIn(msg.reason || 'global_hotkey_alt_s'); return; }
    if (msg.type === 'tts.stop') { audioEngine.stopAllPlayback(); statusDetailOverride = ''; render(store.getState()); return; }
    if (msg.type === 'tts.audio_pcm' && msg.dataBase64) {
      audioEngine.enqueuePcm24k(msg.dataBase64, msg.sampleRate || 24000);
      return;
    }
    if (msg.type === 'tts.audio' && msg.dataBase64) {
      audioEngine.playMp3Tts(msg);
      return;
    }
    if (msg.type === 'session.snapshot' || msg.type === 'assistant.done' || msg.type === 'error') {
      statusDetailOverride = '';
    }
    render(store.applyEvent(msg));
  }

  function collapseToDock(opts) {
    if (exitTimer) return;
    setDrawerOpen(false);
    audioEngine.stopMic();
    audioEngine.stopAllPlayback();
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

  const handleKeyDown = (e) => {
    const tag = e.target?.tagName;
    if (e.key === 'Escape') { if (drawerOpen) setDrawerOpen(false); else triggerBargeIn('escape_key'); }
    else if (e.code === 'Space' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') { e.preventDefault(); triggerBargeIn('space_key'); }
  };
  els.hoverZone.addEventListener('pointerenter', () => setInteractive(true));
  document.addEventListener('pointermove', (e) => setInteractive(Boolean(e.target?.closest?.('.sk-interactive'))));
  document.addEventListener('pointerleave', () => setInteractive(false));
  document.addEventListener('keydown', handleKeyDown);
  els.mascot.addEventListener('click', () => {
    const mode = store.getState().mode;
    if (mode === 'SPEAKING' || mode === 'THINKING' || mode === 'EXECUTING' || audioEngine.isPlaying()) triggerBargeIn('mascot_click');
    else if (!audioEngine.isMicOn()) void audioEngine.startMic();
  });
  els.more.addEventListener('click', (e) => { e.stopPropagation(); setDrawerOpen(!drawerOpen); });
  els.close.addEventListener('click', (e) => { e.stopPropagation(); collapseToDock(); });
  els.liveMode?.addEventListener('change', () => {
    const mode = els.liveMode.value; audioEngine.stopAllPlayback();
    const patch = { conversationMode: mode, geminiLiveOptIn: mode !== 'local' };
    if (!wsSend({ type: 'session.config', patch })) void api?.updateConfig?.(patch);
  });
  const applyCostPolicy = async (mode, extra) => {
    const patch = { costPolicyMode: mode, ...(extra || {}) };
    if (!wsSend({ type: 'session.config', patch })) await api?.updateConfig?.(patch);
  };
  els.btnToggle.addEventListener('click', async () => {
    const st = store.getState();
    if (st.sessionState === 'ACTIVE' || st.sessionState === 'CONNECTING') collapseToDock({ reason: 'user_toggle' });
    else { void wsClient.connect(); await api?.startSession?.({ costPolicyMode: els.costPolicy.value, visionMode: els.visionMode.value, conversationMode: els.liveMode?.value || 'local' }); void audioEngine.startMic(); }
  });
  els.btnRetry.addEventListener('click', async () => { void wsClient.connect(); await api?.startSession?.({ costPolicyMode: els.costPolicy.value, visionMode: els.visionMode.value, retry: true }); void audioEngine.startMic(); });
  els.costPolicy.addEventListener('change', () => {
    const mode = els.costPolicy.value;
    if (mode === 'HYBRID' || mode === 'PAID_ALLOWED') { pendingPolicy = mode; els.warning.classList.remove('hidden'); syncWindowHeight(); return; }
    els.warning.classList.add('hidden'); syncWindowHeight();
    void applyCostPolicy('FREE_ONLY', { paidApiEnabled: false, geminiLiveOptIn: els.liveMode?.value !== 'local', geminiLiveWarningAccepted: false });
  });
  els.btnGeminiConfirm.addEventListener('click', async () => { const mode = pendingPolicy || 'HYBRID'; pendingPolicy = null; els.warning.classList.add('hidden'); syncWindowHeight(); await applyCostPolicy(mode, { paidApiEnabled: true, geminiLiveOptIn: true, geminiLiveWarningAccepted: true }); });
  els.btnGeminiCancel.addEventListener('click', () => { pendingPolicy = null; els.costPolicy.value = 'FREE_ONLY'; els.warning.classList.add('hidden'); syncWindowHeight(); });
  els.textForm.addEventListener('submit', async (e) => {
    e.preventDefault(); const text = els.textInput.value.trim(); if (!text) return;
    els.textInput.value = ''; handleEvent({ type: 'transcript', entry: { role: 'user', source: 'text', text } });
    if (!wsSend({ type: 'input.text', text })) await api?.sendText?.(text);
  });
  els.btnMic.addEventListener('click', () => (audioEngine.isMicOn() ? audioEngine.stopMic() : void audioEngine.startMic()));
  els.btnBargeIn.addEventListener('click', () => triggerBargeIn('user_button'));
  els.visionMode.addEventListener('change', async () => { const patch = { visionMode: els.visionMode.value }; if (!wsSend({ type: 'session.config', patch })) await api?.updateConfig?.(patch); });
  els.btnCapture.addEventListener('click', async () => { if (!wsSend({ type: 'vision.capture', reason: 'manual' })) await api?.captureVision?.('manual'); });
  els.btnPrivacy.addEventListener('click', async () => { const paused = !store.getState().privacyPaused; if (!wsSend({ type: 'vision.privacy', paused })) await api?.setPrivacyPaused?.(paused); });
  els.consent.addEventListener('change', async () => { const granted = Boolean(els.consent.checked); if (!wsSend({ type: 'consent.set', granted })) await api?.setConsent?.(granted); });
  els.btnHandoff.addEventListener('click', async () => { const prompt = els.textInput.value.trim() || 'Kontynuuj bieżące zadanie z NEXUS LIVE.'; if (!wsSend({ type: 'handoff.to_orchestrator', prompt })) await api?.handoffToOrchestrator?.({ prompt }); });
  els.btnStopAi.addEventListener('click', async () => { audioEngine.stopMic(); audioEngine.stopAllPlayback(); if (!wsSend({ type: 'emergency_stop', reason: 'live_ui_stop' })) await api?.emergencyStop?.('live_ui_stop'); });
  els.btnReclaim.addEventListener('click', async () => { if (!wsSend({ type: 'reclaim_control', reason: 'live_ui_reclaim' })) await api?.reclaimControl?.('live_ui_reclaim'); });
  els.btnVoiceLock?.addEventListener('click', () => wsSend({ type: 'session.config', patch: { voiceLockEnabled: els.btnVoiceLock.getAttribute('aria-pressed') !== 'true' } }));
  els.btnVoiceEnroll?.addEventListener('click', () => wsSend({ type: 'voice_lock.enroll_start' }));
  els.btnVoiceClear?.addEventListener('click', () => wsSend({ type: 'voice_lock.clear' }));
  const unsub = api?.onEvent?.(handleEvent);
  window.addEventListener('beforeunload', () => { if (exitTimer) clearTimeout(exitTimer); unsub?.(); audioEngine.stopMic(); audioEngine.stopAllPlayback(); wsClient.dispose(); });
  render(store.getState()); setInteractive(false);
  requestAnimationFrame(() => { els.stage.classList.add('is-entered'); playEnterSpin(); });
  void wsClient.connect(); void audioEngine.startMic();
})();
