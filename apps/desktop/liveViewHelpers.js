(function (globalScope) {
  'use strict';

  function formatEngineBadge(st) {
    if (st.conversationMode === 'gemini_live_1') return 'Tryb: Gemini Live 1 (Native Audio, PL)';
    if (st.conversationMode === 'gemini_live_duplex_1') return 'Tryb: Gemini Live Duplex 1 (beta, EN)';
    const sttName = st.activeSttEngine === 'whisper' ? 'Whisper' : 'TinyASR';
    const ttsName = st.activeTtsEngine === 'piper' ? 'Piper' : st.activeTtsEngine === 'windows' ? 'Windows TTS' : 'Edge Neural';
    const voiceShort = st.activeTtsEngine === 'piper' || st.activeTtsEngine === 'windows'
      ? 'offline'
      : String(st.activeTtsVoice || 'pl-PL-ZofiaNeural').split('-').pop().replace(/Neural$/i, '');
    return `STT: ${sttName} (${st.activeSttLanguage === 'en' ? 'EN' : 'PL'}) · TTS: ${ttsName} (${voiceShort})`;
  }

  function renderCardsToContainer(container, cards, dismissedCardIds, onDismiss) {
    const visible = cards.filter((c) => !dismissedCardIds.has(c.id));
    const frag = document.createDocumentFragment();
    visible.forEach((card, idx) => {
      if (idx > 0) {
        const s = document.createElement('span');
        s.className = 'sk-card-sep'; s.setAttribute('aria-hidden', 'true'); s.textContent = '▶';
        frag.appendChild(s);
      }
      const div = document.createElement('div');
      const cls = card.role === 'user' ? 'sk-card-user' : card.kind === 'error' ? 'sk-card-error' : card.role === 'system' ? 'sk-card-system' : '';
      div.className = `sk-card ${cls}`.trim();
      div.textContent = card.text;
      const x = document.createElement('button');
      x.type = 'button'; x.className = 'sk-card-close'; x.textContent = '×';
      x.setAttribute('aria-label', 'Zamknij komunikat');
      x.addEventListener('click', (e) => { e.stopPropagation(); onDismiss(card.id); });
      div.appendChild(x);
      frag.appendChild(div);
    });
    container.innerHTML = '';
    container.appendChild(frag);
    return visible.length;
  }

  globalScope.nexusLiveViewHelpers = { formatEngineBadge, renderCardsToContainer };
})(typeof window !== 'undefined' ? window : globalThis);
