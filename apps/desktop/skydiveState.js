(function (globalScope) {
  'use strict';

  const MAX_VISIBLE_CARDS = 6;
  const STATUS_LABELS = Object.freeze({
    IDLE: 'Gotowy',
    LISTENING: 'Słucham',
    THINKING: 'Myślę…',
    SPEAKING: 'Mówię',
    OBSERVING: 'Obserwuję',
    EXECUTING: 'Wykonuję',
    PAUSED: 'Wstrzymano',
    ERROR: 'Błąd',
  });

  function computeAudioLevel(floatSamples) {
    if (!floatSamples || !floatSamples.length) return 0;
    let sumSq = 0;
    for (let i = 0; i < floatSamples.length; i += 1) {
      const s = Number(floatSamples[i]) || 0;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / floatSamples.length);
    return Math.min(1, Math.max(0, rms * 4.5));
  }

  function deriveSkydiveMode(snap, flags) {
    const f = flags || {};
    if (f.emergencyStopped || snap?.state === 'PAUSED') return 'PAUSED';
    if (snap?.state === 'ERROR') return 'ERROR';
    if (!snap || snap.state === 'IDLE' || snap.state === 'ENDED') return 'IDLE';
    if (f.executing) return 'EXECUTING';
    if (snap.voiceStatus === 'speaking') return 'SPEAKING';
    if (snap.visionStatus === 'capturing' || f.observing) return 'OBSERVING';
    if (snap.voiceStatus === 'transcribing' || f.thinking || snap.state === 'CONNECTING') return 'THINKING';
    if (snap.voiceStatus === 'listening' || f.micOn) return 'LISTENING';
    return 'LISTENING';
  }

  function createSkydiveStore(options) {
    const maxCards = Math.max(1, Math.min(12, Number(options?.maxCards) || MAX_VISIBLE_CARDS));
    let cardSeq = 0;
    const state = {
      mode: 'IDLE',
      sessionState: 'IDLE',
      label: STATUS_LABELS.IDLE,
      audioLevel: 0,
      micOn: false,
      thinking: false,
      observing: false,
      executing: false,
      emergencyStopped: false,
      provider: 'local',
      model: '—',
      estimatedSpendUsd: 0,
      visionMode: 'on_demand',
      costPolicyMode: 'FREE_ONLY',
      conversationMode: 'local',
      privacyPaused: false,
      desktopConsentGranted: false,
      activeSttEngine: 'tinyasr',
      activeSttLanguage: 'pl',
      activeTtsEngine: 'edge',
      activeTtsVoice: 'pl-PL-ZofiaNeural',
      activeHandoffTaskId: null,
      lastError: null,
      cards: [],
      streamingCardId: null,
    };

    function syncMode() {
      const nextMode = deriveSkydiveMode(
        { state: state.sessionState, voiceStatus: state.voiceStatus, visionStatus: state.visionStatus },
        {
          micOn: state.micOn,
          thinking: state.thinking,
          observing: state.observing,
          executing: state.executing,
          emergencyStopped: state.emergencyStopped,
        },
      );
      state.mode = nextMode;
      state.label = STATUS_LABELS[nextMode] || STATUS_LABELS.IDLE;
    }

    function trimCards() {
      if (state.cards.length > maxCards) {
        const overflow = state.cards.length - maxCards;
        const removed = state.cards.splice(0, overflow);
        if (state.streamingCardId && removed.some((c) => c.id === state.streamingCardId)) {
          state.streamingCardId = null;
        }
      }
    }

    function addCard(role, text, opts) {
      const clean = String(text || '').trim();
      if (!clean && !opts?.allowEmpty) return null;
      const card = {
        id: `sk-${++cardSeq}`,
        role: role || 'assistant',
        text: String(text || ''),
        kind: opts?.kind || 'message',
        streaming: Boolean(opts?.streaming),
        timestamp: Date.now(),
      };
      state.cards.push(card);
      trimCards();
      return card;
    }

    function clearCards() {
      state.cards = [];
      state.streamingCardId = null;
    }

    function setMicState(on, audioLevel) {
      state.micOn = Boolean(on);
      if (!state.micOn) state.audioLevel = 0;
      else if (typeof audioLevel === 'number' && Number.isFinite(audioLevel)) {
        state.audioLevel = Math.min(1, Math.max(0, audioLevel));
      }
      syncMode();
      return getState();
    }

    function setAudioLevel(level) {
      if (!Number.isFinite(level)) return getState();
      state.audioLevel = Math.min(1, Math.max(0, level));
      return getState();
    }

    function applySnapshot(snap) {
      if (!snap || typeof snap !== 'object') return getState();
      state.sessionState = snap.state || 'IDLE';
      state.voiceStatus = snap.voiceStatus || 'idle';
      state.visionStatus = snap.visionStatus || 'off';
      state.provider = snap.activeProvider || 'local';
      state.model = snap.activeModel || '—';
      state.estimatedSpendUsd = Number(snap.estimatedSpendUsd || 0);
      if (snap.activeSttEngine) state.activeSttEngine = snap.activeSttEngine;
      if (snap.activeSttLanguage) state.activeSttLanguage = snap.activeSttLanguage;
      if (snap.activeTtsEngine) state.activeTtsEngine = snap.activeTtsEngine;
      if (snap.activeTtsVoice) state.activeTtsVoice = snap.activeTtsVoice;
      state.activeHandoffTaskId = snap.activeHandoffTaskId || null;
      if (snap.config) {
        state.costPolicyMode = snap.config.costPolicyMode || state.costPolicyMode;
        state.conversationMode = snap.config.conversationMode || state.conversationMode;
        state.visionMode = snap.config.visionMode || state.visionMode;
        state.privacyPaused = Boolean(snap.config.visionPrivacyPaused);
      }
      if (typeof snap.desktopConsentGranted === 'boolean') {
        state.desktopConsentGranted = snap.desktopConsentGranted;
      }
      if (state.sessionState === 'ACTIVE' || state.sessionState === 'IDLE') {
        state.emergencyStopped = false;
      }
      if (state.sessionState === 'IDLE' || state.sessionState === 'ENDED') {
        state.thinking = false;
        state.observing = false;
        state.executing = false;
      }
      if (snap.lastError) {
        state.lastError = snap.lastError;
      }
      syncMode();
      return getState();
    }

    function applyEvent(msg) {
      if (!msg || typeof msg !== 'object') return getState();
      const type = msg.type;
      const p = msg.payload || {};

      if (type === 'session.snapshot') {
        return applySnapshot(msg.snapshot);
      }
      if (type === 'transcript' && msg.entry?.text) {
        const role = msg.entry.role || 'assistant';
        const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
        const normText = norm(msg.entry.text);
        const recentDup = state.cards.slice(-3).find((c) => normText && norm(c.text) === normText && Date.now() - c.timestamp < 6000);
        if (role === 'user') state.thinking = true;
        const existing = role === 'assistant' && state.streamingCardId ? state.cards.find((c) => c.id === state.streamingCardId) : null;
        if (existing) { existing.text = String(msg.entry.text); existing.streaming = false; state.streamingCardId = null; }
        else if (!recentDup) addCard(role, msg.entry.text, { kind: msg.entry.source || 'message' });
        syncMode();
        return getState();
      }
      if (type === 'assistant.delta') {
        state.thinking = false;
        state.voiceStatus = 'speaking';
        const deltaText = String(msg.text || '');
        const existing = state.streamingCardId
          ? state.cards.find((c) => c.id === state.streamingCardId)
          : null;
        if (!existing) {
          const created = addCard('assistant', deltaText, { streaming: true, allowEmpty: true });
          if (created) state.streamingCardId = created.id;
        } else if (msg.replace) {
          existing.text = deltaText;
        } else {
          existing.text += deltaText;
        }
        syncMode();
        return getState();
      }
      if (type === 'assistant.done') {
        const existing = state.streamingCardId
          ? state.cards.find((c) => c.id === state.streamingCardId)
          : null;
        if (existing) existing.streaming = false;
        state.streamingCardId = null;
        state.thinking = false;
        if (state.voiceStatus === 'speaking') state.voiceStatus = state.micOn ? 'listening' : 'idle';
        if (typeof msg.estimatedSpendUsd === 'number') state.estimatedSpendUsd = msg.estimatedSpendUsd;
        if (msg.provider) state.provider = msg.provider;
        if (msg.modelId) state.model = msg.modelId;
        syncMode();
        return getState();
      }
      if (type === 'vision.frame') {
        state.observing = true;
        const winLabel = msg.activeWindow ? `Ekran: ${msg.activeWindow}` : 'Zrobiono zrzut ekranu';
        if (!msg.skipped) addCard('system', winLabel, { kind: 'info' });
        syncMode();
        return getState();
      }
      if (type === 'task.tool_started') {
        state.executing = true;
        state.thinking = false;
        const label = p.summary || p.toolName || 'Wykonywanie akcji…';
        addCard('system', label, { kind: 'action' });
        syncMode();
        return getState();
      }
      if (type === 'task.tool_completed') {
        state.executing = false;
        syncMode();
        return getState();
      }
      if (type === 'task.tool_failed') {
        state.executing = false;
        const label = p.summary || p.toolName || 'Błąd operacji';
        addCard('system', `Błąd: ${label}`, { kind: 'error' });
        syncMode();
        return getState();
      }
      if (type === 'computer.emergency_stop') {
        state.emergencyStopped = Boolean(p.active);
        state.executing = false;
        state.thinking = false;
        state.observing = false;
        if (state.emergencyStopped) {
          addCard('system', p.reason || 'Emergency Stop aktywny', { kind: 'error' });
        }
        syncMode();
        return getState();
      }
      if (type === 'handoff.created') {
        state.activeHandoffTaskId = msg.taskId || null;
        syncMode();
        return getState();
      }
      if (type === 'error') {
        state.thinking = false;
        state.executing = false;
        state.lastError = msg.message || msg.code || 'Nieznany błąd';
        addCard('system', `${msg.code || 'ERROR'}: ${msg.message || 'Nieznany błąd'}`, { kind: 'error' });
        syncMode();
        return getState();
      }
      return getState();
    }

    function getState() {
      return {
        ...state,
        cards: state.cards.map((c) => ({ ...c })),
      };
    }

    return { applySnapshot, applyEvent, addCard, clearCards, setMicState, setAudioLevel, getState };
  }

  globalScope.nexusSkydiveState = {
    MAX_VISIBLE_CARDS,
    STATUS_LABELS,
    computeAudioLevel,
    deriveSkydiveMode,
    createSkydiveStore,
  };
})(typeof window !== 'undefined' ? window : globalThis);
