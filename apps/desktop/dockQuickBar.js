(function () {
  const CHEVRON_SVG = '<svg class="island-bot-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
  const CHECK_SVG = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
  const SEND_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';

  function defaultEscapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function providerMeta(p) {
    if (p === 'gemini') return { label: 'GEM', cls: ' is-gem' };
    if (p === 'openrouter') return { label: 'OR', cls: ' is-or' };
    if (p === 'antigravity') return { label: 'AGY', cls: ' is-agy' };
    return { label: String(p || 'AI').toUpperCase().slice(0, 4), cls: '' };
  }

  function shortModelLabel(modelKey, selectedBot, models) {
    if (!modelKey) {
      const def = selectedBot?.aiConfig?.primary?.modelId;
      return def ? def.split('/').pop() : 'Auto';
    }
    const found = models.find((m) => `${m.provider}::${m.id}` === modelKey);
    const raw = found?.displayName || modelKey.split('::')[1] || modelKey;
    return raw.split('/').pop();
  }

  function renderPreview(preview, esc) {
    if (!preview) return '';
    const isStreaming = preview.status === 'streaming';
    const isError = preview.status === 'error';
    const statusCls = isError ? ' is-error' : isStreaming ? ' is-streaming' : ' is-done';
    const statusText = isError ? 'Błąd' : isStreaming ? (preview.step || 'Pisze...') : 'Gotowe';
    const bodyText = isError
      ? (preview.error || preview.text || 'Wystąpił błąd.')
      : (preview.text || 'Oczekiwanie na odpowiedź modelu...');
    const closeLabel = isStreaming ? 'Stop' : '✕';

    return `
      <div class="island-quick-preview" id="quick-preview">
        <div class="island-quick-preview-hd">
          <span class="island-quick-preview-meta">
            <strong>${esc(preview.botName || 'Bot')}</strong>
            ${preview.modelLabel ? `<span class="island-quick-preview-model"> · ${esc(preview.modelLabel)}</span>` : ''}
          </span>
          <span class="island-quick-preview-actions">
            <span class="island-quick-preview-status${statusCls}">${esc(statusText)}</span>
            <button class="island-quick-preview-btn" id="quick-open-chat" type="button">Otwórz</button>
            <button class="island-quick-preview-btn" id="quick-close-preview" type="button" aria-label="${isStreaming ? 'Przerwij odpowiedź' : 'Zamknij podgląd'}">${closeLabel}</button>
          </span>
        </div>
        <div class="island-quick-preview-body" id="quick-preview-body">${esc(bodyText)}</div>
      </div>`;
  }

  function renderQuickBar(agents, opts) {
    const o = opts || {};
    if (!o.quickOpen) return '';
    const list = Array.isArray(agents) ? agents : [];
    const models = Array.isArray(o.models) ? o.models : [];
    const esc = typeof o.escapeHtml === 'function' ? o.escapeHtml : defaultEscapeHtml;
    const renderMascot = typeof o.renderMascot === 'function' ? o.renderMascot : () => '';
    const selectedId = o.quickTargetId || o.lastAgentId || list[0]?.agentId || '';
    const selected = list.find((a) => a.agentId === selectedId) || list[0] || null;
    const triggerIcon = selected ? renderMascot(selected, 16) : '';
    const botMenuOpen = Boolean(o.botMenuOpen);
    const modelMenuOpen = Boolean(o.modelMenuOpen);
    const selectedModelKey = String(o.quickModelKey || '');
    const modelSearch = String(o.modelSearch || '');
    const quickDraft = String(o.quickDraft || '');
    const hasText = quickDraft.trim().length > 0;

    const botMenuHtml = botMenuOpen
      ? `<div class="island-bot-menu" role="listbox">${list.map((a) => {
        const active = a.agentId === selected?.agentId;
        return `<button class="island-bot-opt${active ? ' is-selected' : ''}" data-pick-bot="${esc(a.agentId)}" type="button" role="option" aria-selected="${active}">
          <span class="island-bot-dot">${renderMascot(a, 16)}</span>
          <span class="island-bot-opt-name">${esc(a.name)}</span>
          ${active ? `<span class="island-bot-check">${CHECK_SVG}</span>` : ''}
        </button>`;
      }).join('')}</div>`
      : '';

    const needle = modelSearch.trim().toLowerCase();
    const filteredModels = needle
      ? models.filter((m) => `${m.provider} ${m.id} ${m.displayName}`.toLowerCase().includes(needle))
      : models;

    const modelRowsHtml = filteredModels.length > 0
      ? filteredModels.slice(0, 60).map((m) => {
        const key = `${m.provider}::${m.id}`;
        const active = key === selectedModelKey;
        const pm = providerMeta(m.provider);
        return `<button class="island-bot-opt${active ? ' is-selected' : ''}" data-pick-model="${esc(key)}" type="button" role="option" aria-selected="${active}">
          <span class="island-model-tag${pm.cls}">${pm.label}</span>
          <span class="island-bot-opt-name">${esc(m.displayName)}</span>
          ${m.isFree ? '<span class="island-model-free">FREE</span>' : ''}
          ${active ? `<span class="island-bot-check">${CHECK_SVG}</span>` : ''}
        </button>`;
      }).join('')
      : `<div class="island-menu-empty">Brak modeli dla „${esc(modelSearch)}”</div>`;

    const modelMenuHtml = modelMenuOpen
      ? `<div class="island-bot-menu island-model-menu" role="listbox">
          <div class="island-model-search-wrap">
            <input class="island-model-search" id="model-search" type="text" value="${esc(modelSearch)}" placeholder="Szukaj modelu..." autocomplete="off" />
          </div>
          <div class="island-model-list">
            <button class="island-bot-opt${!selectedModelKey ? ' is-selected' : ''}" data-pick-model="" type="button" role="option" aria-selected="${!selectedModelKey}">
              <span class="island-model-tag is-bot">BOT</span>
              <span class="island-bot-opt-name">Domyślny model bota</span>
              ${!selectedModelKey ? `<span class="island-bot-check">${CHECK_SVG}</span>` : ''}
            </button>
            ${modelRowsHtml}
          </div>
        </div>`
      : '';

    return `
      <div class="island-quick-wrap" id="quick-wrap">
        <form class="island-quick" id="quick-form">
          <input class="island-quick-input" id="quick-input" type="text" value="${esc(quickDraft)}" placeholder="Szybkie polecenie..." autocomplete="off" />
          <span class="island-quick-sep" aria-hidden="true"></span>
          <button class="island-bot-trigger${botMenuOpen ? ' is-open' : ''}" id="bot-trigger" type="button" aria-expanded="${botMenuOpen}" aria-label="Wybierz bota">
            <span class="island-bot-dot">${triggerIcon}</span>
            <span class="island-bot-label">${esc(selected?.name || 'Bot')}</span>
            ${CHEVRON_SVG}
          </button>
          <button class="island-bot-trigger island-model-trigger${modelMenuOpen ? ' is-open' : ''}" id="model-trigger" type="button" aria-expanded="${modelMenuOpen}" aria-label="Wybierz model">
            <span class="island-bot-label">${esc(shortModelLabel(selectedModelKey, selected, models))}</span>
            ${CHEVRON_SVG}
          </button>
          <button class="island-quick-send${hasText ? ' has-text' : ''}" id="quick-send" type="submit" aria-label="Wyślij">${SEND_SVG}</button>
        </form>
        ${botMenuHtml}${modelMenuHtml}${renderPreview(o.quickPreview, esc)}
      </div>`;
  }

  const api = { renderQuickBar };
  if (typeof window !== 'undefined') window.nexusDockQuickBar = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
