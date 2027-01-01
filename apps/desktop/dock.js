const WORKING_STATES = new Set([
  'working', 'thinking', 'running', 'streaming', 'generating',
]);
const WAITING_STATES = new Set([
  'waiting', 'awaiting_user', 'awaiting_human_auth', 'waiting_approval', 'needs_approval',
]);
const DONE_STATES = new Set(['completed', 'done']);
const FAILED_STATES = new Set(['failed', 'error']);
const RECENT_RESULT_TTL_MS = 3000;
const STALE_WORKING_MS = 110000;
const FADE_LEAD_MS = 300;
const DRAG_THRESHOLD_PX = 5;
const IDLE_MIN_WIDTH = 280;
const QUICK_WINDOW_WIDTH = 540;
const BASE_WINDOW_HEIGHT = 66;
const WINDOW_PAD_X = 44;
const SKYDIVE_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 2.8c2.2 0 3.7 1.3 4.3 3 1.9.2 3.7 1.7 3.7 3.8 0 1.2-.5 2.2-1.2 3 .7 1.2.4 3.1-.9 4.2-1 .9-2.4 1.1-3.5.7-.9 1.6-2.9 2.4-4.7 1.8-1.2-.4-2.1-1.3-2.6-2.5-1.8.2-3.5-1-3.5-3 0-1.1.5-2.1 1.2-2.8-1-1.3-.9-3.4.5-4.7 1.1-1 2.4-1.2 3.6-.8.6-1.6 1.8-2.7 3.1-2.7z" fill="#38bdf8"/><path d="M12 7.5c.4 2.2 1.8 3.6 4 4-2.2.4-3.6 1.8-4 4-.4-2.2-1.8-3.6-4-4 2.2-.4 3.6-1.8 4-4z" fill="#ffffff"/></svg>`;
const TERMINAL_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>`;
const DOTS_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>`;
const CHECK_SVG = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;
const ALERT_SVG = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
const DATE_FMT = new Intl.DateTimeFormat('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });

let currentState = { connected: false, snapshot: { latestSeq: 0, agents: [] }, settings: {} };
let quickTargets = { agents: [], models: [] };
let lastAgentId = null;
let quickOpen = false;
let botMenuOpen = false;
let modelMenuOpen = false;
let quickTargetId = '';
let quickModelKey = '';
let modelSearch = '';
let quickDraft = '';
let quickPreview = null;
let geminiGuideFeedback = '';
let geminiGuideDismissedTs = 0;
let lastRenderKey = '';
const recentResultMap = new Map();
const lastKnownStates = new Map();
const rootEl = document.getElementById('island-root');

function escapeHtml(text) {
  return String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function formatClock() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function formatHoverInfo(activeCount) {
  const datePart = DATE_FMT.format(new Date()).replace(/\.$/, '');
  const label = datePart.charAt(0).toUpperCase() + datePart.slice(1);
  return activeCount > 0 ? `${label} · ${activeCount} aktywnych` : `${label} · Gotowe (0)`;
}
function renderMascot(agent, size) {
  if (!agent || typeof window.renderNexusMascot !== 'function') return '';
  return window.renderNexusMascot(agent.icon, agent.avatarColor, size);
}
function getQuickAgents() {
  const snap = Array.isArray(currentState.snapshot?.agents) ? currentState.snapshot.agents : [];
  const map = new Map(snap.map((a) => [a.agentId, a]));
  for (const a of quickTargets.agents) {
    map.set(a.agentId, { ...(map.get(a.agentId) || {}), ...a });
  }
  return Array.from(map.values());
}
async function loadQuickTargets() {
  try {
    const res = await window.nexusDock.getQuickTargets?.();
    if (res) { quickTargets = { agents: res.agents || [], models: res.models || [] }; render(); }
  } catch { /* fallback to snapshot agents */ }
}

function getVisibleAgents(agents) {
  const now = Date.now();
  return agents.filter((a) => {
    const st = String(a.state || a.status || '').toLowerCase();
    const prevSt = lastKnownStates.get(a.agentId);
    lastKnownStates.set(a.agentId, st);
    if (WORKING_STATES.has(st) || WAITING_STATES.has(st)) {
      const updated = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
      if (updated > 0 && now - updated > STALE_WORKING_MS) { recentResultMap.delete(a.agentId); return false; }
      lastAgentId = a.agentId; recentResultMap.delete(a.agentId); return true;
    }
    if (DONE_STATES.has(st) || FAILED_STATES.has(st)) {
      if (prevSt && WORKING_STATES.has(prevSt)) { recentResultMap.set(a.agentId, now + RECENT_RESULT_TTL_MS); return true; }
      if (!recentResultMap.has(a.agentId)) {
        const updated = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
        if (now - updated < RECENT_RESULT_TTL_MS) { recentResultMap.set(a.agentId, now + RECENT_RESULT_TTL_MS); return true; }
        return false;
      }
      if (now < recentResultMap.get(a.agentId)) return true;
      recentResultMap.delete(a.agentId);
      return false;
    }
    recentResultMap.delete(a.agentId);
    return false;
  });
}

function resolveActiveProfile(isWorking) {
  const s = currentState.settings || {};
  const prof = isWorking ? s.workingProfile : s.idleProfile;
  return {
    scale: Math.min(2.0, Math.max(0.8, Number(prof?.scale ?? s.scale) || 1.0)),
    mScale: Math.min(1.8, Math.max(0.8, Number(prof?.mascotScale ?? s.mascotScale) || 1.0)),
    opacity: Math.min(1.0, Math.max(0.6, Number(prof?.opacity ?? s.opacity) || 0.94)),
    glow: Math.min(1.8, Math.max(0.5, Number(prof?.glowIntensity ?? s.glowIntensity) || 1.0)),
    showClock: typeof prof?.showClock === 'boolean' ? prof.showClock : (isWorking ? false : s.showClockInIdle !== false),
    animationsEnabled: typeof prof?.animationsEnabled === 'boolean' ? prof.animationsEnabled : s.animationsEnabled !== false,
  };
}

function applySettingsCss(isWorking) {
  const meta = resolveActiveProfile(isWorking);
  const r = document.documentElement.style;
  r.setProperty('--dock-scale', String(meta.scale));
  r.setProperty('--mascot-scale', String(meta.mScale));
  r.setProperty('--dock-bg-opacity', String(meta.opacity));
  r.setProperty('--glow-intensity', String(meta.glow));
  rootEl.classList.toggle('no-animations', !meta.animationsEnabled);
  return meta;
}

function renderRightActions() {
  return `
    <span class="island-actions">
      <button class="island-term-btn${currentState.skydiveOpen ? ' is-skydive-active' : ''}" id="skydive-toggle" type="button" title="Otwórz NEXUS Live" aria-label="Otwórz NEXUS Live">${SKYDIVE_SVG}</button>
      <button class="island-icon-btn${quickOpen ? ' is-open' : ''}" id="quick-term-toggle" type="button" title="Szybkie polecenie (Terminal)" aria-label="Szybkie polecenie" aria-expanded="${quickOpen}">${TERMINAL_SVG}</button>
      <button class="island-icon-btn" id="open-nexus-toggle" type="button" title="Otwórz pełną stronę NEXUS (localhost)" aria-label="Otwórz NEXUS">${DOTS_SVG}</button>
    </span>`;
}

function renderIdleShell(agents, activeCount) {
  const dotClass = currentState.connected ? 'is-connected' : '';
  const connTitle = currentState.connected ? 'Backend połączony' : 'Łączenie z backendem...';
  const targetId = lastAgentId || agents[0]?.agentId || '';
  const showClock = resolveActiveProfile(false).showClock;
  return `
    <div class="island-shell is-idle${showClock ? '' : ' no-clock'}">
      <span class="island-conn-dot ${dotClass}" title="${connTitle}"></span>
      <button class="island-center${showClock ? '' : ' is-compact'}" data-agent="${escapeHtml(targetId)}" type="button" title="Otwórz NEXUS (przeciągnij, aby przenieść)">
        ${showClock ? `<span class="island-clock">${formatClock()}</span><span class="island-hover-info">${escapeHtml(formatHoverInfo(activeCount))}</span>` : ''}
      </button>
      ${window.nexusDesktopControlUi.renderDesktopControlToggle(currentState.desktopControl)}
      ${renderRightActions()}
    </div>`;
}

function renderAgentSegment(agent) {
  const st = String(agent.state || agent.status || '').toLowerCase();
  const isDone = DONE_STATES.has(st);
  const isFailed = FAILED_STATES.has(st);
  const isWaiting = WAITING_STATES.has(st);
  const stateCls = isDone ? ' is-completed' : isFailed ? ' is-failed' : isWaiting ? ' is-waiting' : ' is-working';
  const expiry = recentResultMap.get(agent.agentId);
  const isFading = (isDone || isFailed) && expiry && expiry - Date.now() <= FADE_LEAD_MS;
  const badge = isDone ? `<span class="island-badge">${CHECK_SVG}Gotowe</span>`
    : isFailed ? `<span class="island-badge is-failed">${ALERT_SVG}Błąd</span>`
      : isWaiting ? `<span class="island-badge is-waiting" style="color:#fbbf24;border-color:rgba(251,191,36,0.4);background:rgba(245,158,11,0.14);">Oczekuje</span>`
        : `<span class="island-badge"><span class="island-spin"></span>Pracuje</span>`;
  const mascotSvg = renderMascot(agent, 22).replace('class="nx-mascot ', `class="nx-mascot${stateCls} `);
  return `
    <button class="island-agent${stateCls}${isFading ? ' is-fading' : ''}" data-agent="${escapeHtml(agent.agentId)}" data-task="${escapeHtml(agent.taskId || '')}" type="button" title="Otwórz czat: ${escapeHtml(agent.name)} (przeciągnij, aby przenieść)">
      <span class="island-left">
        <span class="island-avatar${stateCls}">${mascotSvg}</span>
        <span class="island-name">${escapeHtml(agent.name)}</span>
      </span>${badge}
    </button>`;
}

function buildRenderKey(visible, agents, meta) {
  const qk = `${quickOpen ? 1 : 0}:${botMenuOpen ? 1 : 0}:${modelMenuOpen ? 1 : 0}:${quickTargetId}:${quickModelKey}:${modelSearch}:${quickTargets.models.length}:${quickPreview ? `${quickPreview.requestId}:${quickPreview.status}` : ''}`;
  const sk = `${meta.scale}:${meta.mScale}:${meta.showClock ? 1 : 0}`;
  const dc = `${currentState.desktopControl?.settings?.desktopControlMode || ''}:${currentState.desktopControl?.lease?.owner || ''}:${currentState.desktopControl?.reclaimHotkeyAvailable === false ? 0 : 1}:${currentState.desktopControl?.lease?.reason || ''}`;
  const gg = currentState.geminiGuide;
  const ggKey = gg && gg.timestamp !== geminiGuideDismissedTs ? `${gg.step}:${gg.state}:${gg.timestamp}:${geminiGuideFeedback}:${gg.state === 'working' ? Math.floor(Date.now() / 1000) : 0}` : '';
  if (visible.length === 0) {
    return `idle:${sk}:${currentState.connected ? 1 : 0}:${currentState.skydiveOpen ? 1 : 0}:${dc}:${qk}:${ggKey}:${agents.map((a) => `${a.agentId}:${a.name}:${a.icon}:${a.avatarColor}`).join(',')}`;
  }
  const now = Date.now();
  return `active:${sk}:${ggKey}:${visible.map((a) => {
    const st = String(a.state || a.status || '').toLowerCase();
    const expiry = recentResultMap.get(a.agentId);
    const fading = (DONE_STATES.has(st) || FAILED_STATES.has(st)) && expiry && expiry - now <= FADE_LEAD_MS ? 1 : 0;
    return `${a.agentId}:${st}:${a.name}:${a.icon}:${a.avatarColor}:${a.taskId || ''}:${fading}`;
  }).join('|')}:${dc}:${qk}`;
}

function refreshClockText(activeCount) {
  const clockEl = rootEl.querySelector('.island-clock');
  if (clockEl) { const next = formatClock(); if (clockEl.textContent !== next) clockEl.textContent = next; }
  const hoverEl = rootEl.querySelector('.island-hover-info');
  if (hoverEl) { const next = formatHoverInfo(activeCount); if (hoverEl.textContent !== next) hoverEl.textContent = next; }
}

function render(focusTargetId) {
  const snapAgents = Array.isArray(currentState.snapshot?.agents) ? currentState.snapshot.agents : [];
  const quickAgents = getQuickAgents();
  const visible = getVisibleAgents(snapAgents);
  const meta = applySettingsCss(visible.length > 0);
  const key = buildRenderKey(visible, quickAgents, meta);
  if (key === lastRenderKey) { refreshClockText(visible.length); return; }
  lastRenderKey = key;

  const extraH = Math.max(0, Math.round(22 * meta.scale * (meta.mScale - 1)));
  const scaledH = Math.round(BASE_WINDOW_HEIGHT * meta.scale) + extraH;
  const quickHtml = window.nexusDockQuickBar.renderQuickBar(quickAgents, {
    quickOpen, botMenuOpen, modelMenuOpen, quickTargetId, quickModelKey, modelSearch,
    lastAgentId, quickDraft, models: quickTargets.models, quickPreview, escapeHtml, renderMascot,
  });

  const gg = currentState.geminiGuide;
  const ggDismissed = Boolean(gg && gg.timestamp === geminiGuideDismissedTs);
  const guideHtml = window.nexusDockGeminiGuide?.renderGeminiGuide?.(gg, { escapeHtml, dismissed: ggDismissed, feedback: geminiGuideFeedback }) || '';

  if (visible.length === 0) {
    rootEl.innerHTML = `${renderIdleShell(quickAgents, 0)}${guideHtml}${quickHtml}`;
  } else {
    rootEl.innerHTML = `<div class="island-shell is-active">${visible.map(renderAgentSegment).join('<span class="island-sep" aria-hidden="true"></span>')}${window.nexusDesktopControlUi.renderDesktopControlToggle(currentState.desktopControl)}${renderRightActions()}</div>${guideHtml}${quickHtml}`;
  }

  const shellEl = rootEl.querySelector('.island-shell');
  const shellW = Math.ceil(Math.max(shellEl?.getBoundingClientRect().width || 0, shellEl?.scrollWidth || 0, IDLE_MIN_WIDTH * meta.scale) + WINDOW_PAD_X);
  const menuH = botMenuOpen ? Math.min(232, Math.max(1, quickAgents.length) * 34 + 22) : modelMenuOpen ? 276 : 0;
  const previewH = quickPreview ? 184 : 0;
  const quickH = quickOpen ? 58 + menuH + previewH : 0;
  const guideH = guideHtml ? Math.ceil((rootEl.querySelector('#gemini-guide-bar')?.getBoundingClientRect().height || 108) + 10) : 0;

  void window.nexusDock.setMode({
    mode: visible.length > 0 ? 'active' : 'idle',
    activeCount: visible.length,
    width: guideHtml ? Math.max(388, quickOpen ? Math.max(QUICK_WINDOW_WIDTH, shellW) : shellW) : (quickOpen ? Math.max(QUICK_WINDOW_WIDTH, shellW) : shellW),
    height: scaledH + guideH + quickH,
    focus: Boolean(focusTargetId),
  });

  if (focusTargetId) setTimeout(() => document.getElementById(focusTargetId)?.focus(), 20);
  else if (quickOpen && !botMenuOpen && !modelMenuOpen && !quickPreview) setTimeout(() => document.getElementById('quick-input')?.focus(), 20);
}

function updatePreviewDom() {
  if (!quickPreview) return;
  const bodyEl = document.getElementById('quick-preview-body');
  const statusEl = rootEl.querySelector('.island-quick-preview-status');
  const modelEl = rootEl.querySelector('.island-quick-preview-model');
  const closeBtn = document.getElementById('quick-close-preview');
  if (!bodyEl || !statusEl) { render(); return; }
  const isErr = quickPreview.status === 'error';
  const isStream = quickPreview.status === 'streaming';
  statusEl.className = `island-quick-preview-status ${isErr ? 'is-error' : isStream ? 'is-streaming' : 'is-done'}`;
  statusEl.textContent = isErr ? 'Błąd' : isStream ? (quickPreview.step || 'Pisze...') : 'Gotowe';
  if (modelEl && quickPreview.modelLabel) modelEl.textContent = `· ${quickPreview.modelLabel}`;
  if (closeBtn) closeBtn.textContent = isStream ? 'Stop' : '✕';
  bodyEl.textContent = isErr ? (quickPreview.error || quickPreview.text || 'Błąd.') : (quickPreview.text || 'Oczekiwanie na odpowiedź...');
  bodyEl.scrollTop = bodyEl.scrollHeight;
}

let dragState = null;
let suppressNextClick = false;
rootEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('#quick-wrap, [data-gg-action], #skydive-toggle, #quick-term-toggle, #open-nexus-toggle, #desktop-control-toggle')) return;
  dragState = { pointerId: e.pointerId, startScreenX: e.screenX, startScreenY: e.screenY, originX: window.screenX, originY: window.screenY, moved: false };
  rootEl.setPointerCapture?.(e.pointerId);
});
rootEl.addEventListener('pointermove', (e) => {
  if (!dragState || e.pointerId !== dragState.pointerId) return;
  const dx = e.screenX - dragState.startScreenX, dy = e.screenY - dragState.startScreenY;
  if (!dragState.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
  dragState.moved = true;
  rootEl.classList.add('is-dragging');
  void window.nexusDock.setPosition({ x: dragState.originX + dx, y: dragState.originY + dy });
});
function finishDrag(e) {
  if (!dragState || e.pointerId !== dragState.pointerId) return;
  const didMove = dragState.moved;
  rootEl.classList.remove('is-dragging'); dragState = null;
  if (didMove) { suppressNextClick = true; setTimeout(() => { suppressNextClick = false; }, 120); }
}
rootEl.addEventListener('pointerup', finishDrag);
rootEl.addEventListener('pointercancel', finishDrag);

rootEl.addEventListener('input', (e) => {
  if (e.target.id === 'quick-input') {
    quickDraft = e.target.value;
    document.getElementById('quick-send')?.classList.toggle('has-text', quickDraft.trim().length > 0);
  } else if (e.target.id === 'model-search') {
    modelSearch = e.target.value;
    const pos = e.target.selectionStart ?? modelSearch.length;
    render('model-search');
    setTimeout(() => {
      const inp = document.getElementById('model-search');
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
    }, 25);
  }
});

rootEl.addEventListener('click', (e) => {
  if (suppressNextClick) { e.preventDefault(); e.stopPropagation(); suppressNextClick = false; return; }
  if (window.nexusDesktopControlUi.handleDesktopControlClick(e, currentState.desktopControl)) return;
  const ggBtn = e.target.closest('[data-gg-action]');
  if (ggBtn) {
    const action = ggBtn.getAttribute('data-gg-action');
    const projectId = ggBtn.getAttribute('data-gg-project') || '';
    if (action === 'dismiss') { geminiGuideDismissedTs = currentState.geminiGuide?.timestamp || 0; render(); }
    void window.nexusDock.geminiGuideAction?.({ action, projectId }).then((res) => {
      if (action === 'copy_lyria_prompt' && res?.ok) {
        geminiGuideFeedback = 'Skopiowano ✓'; render();
        setTimeout(() => { geminiGuideFeedback = ''; render(); }, 2200);
      }
    }).catch(() => {});
    return;
  }

  if (e.target.closest('#skydive-toggle')) {
    rootEl.classList.remove('is-dock-returning'); rootEl.classList.add('is-dock-leaving');
    setTimeout(() => rootEl.classList.remove('is-dock-leaving'), 260);
    void window.nexusDock.openLive?.(); return;
  }
  if (e.target.closest('#quick-term-toggle')) {
    quickOpen = !quickOpen;
    if (!quickOpen) { botMenuOpen = false; modelMenuOpen = false; }
    else void loadQuickTargets();
    render(quickOpen ? 'quick-input' : undefined);
    return;
  }
  if (e.target.closest('#open-nexus-toggle')) {
    window.nexusDock.openDeepLink({}); return;
  }
  if (e.target.closest('#quick-open-chat')) {
    window.nexusDock.openDeepLink({ agentId: quickPreview?.botId || quickTargetId || undefined }); return;
  }
  if (e.target.closest('#quick-close-preview')) {
    if (quickPreview?.status === 'streaming') {
      void window.nexusDock.abortQuickCommand?.(quickPreview.requestId);
      quickPreview.status = 'done'; quickPreview.step = 'Przerwano';
      render();
    } else {
      quickPreview = null; render();
    }
    return;
  }
  const pickBot = e.target.closest('[data-pick-bot]');
  if (pickBot) { quickTargetId = pickBot.dataset.pickBot || ''; botMenuOpen = false; render('quick-input'); return; }
  const pickModel = e.target.closest('[data-pick-model]');
  if (pickModel) { quickModelKey = pickModel.dataset.pickModel || ''; modelMenuOpen = false; modelSearch = ''; render('quick-input'); return; }
  if (e.target.closest('#bot-trigger')) { botMenuOpen = !botMenuOpen; modelMenuOpen = false; render(); return; }
  if (e.target.closest('#model-trigger')) { modelMenuOpen = !modelMenuOpen; botMenuOpen = false; render(modelMenuOpen ? 'model-search' : 'quick-input'); return; }
  if (e.target.closest('#quick-wrap')) return;

  const btn = e.target.closest('[data-agent]');
  if (btn) window.nexusDock.openDeepLink({ agentId: btn.dataset.agent || undefined, taskId: btn.dataset.task || undefined });
});

rootEl.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !quickOpen) return;
  if (botMenuOpen || modelMenuOpen) { botMenuOpen = false; modelMenuOpen = false; }
  else quickOpen = false;
  render();
});

rootEl.addEventListener('submit', async (e) => {
  if (e.target.id !== 'quick-form') return;
  e.preventDefault();
  const agents = getQuickAgents();
  const prompt = (document.getElementById('quick-input')?.value || '').trim();
  const botId = quickTargetId || lastAgentId || agents[0]?.agentId || '';
  if (!prompt || !botId) return;
  const bot = agents.find((a) => a.agentId === botId);
  let primary = null;
  let mode = 'auto_fallback';
  if (quickModelKey && quickModelKey.includes('::')) {
    const [provider, ...rest] = quickModelKey.split('::');
    primary = { provider, modelId: rest.join('::') };
    mode = 'manual';
  } else if (bot?.aiConfig?.primary) {
    primary = bot.aiConfig.primary;
    mode = bot.aiConfig.mode || 'auto_fallback';
  }

  if (quickPreview?.status === 'streaming') void window.nexusDock.abortQuickCommand?.(quickPreview.requestId);
  const requestId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  lastAgentId = botId; quickTargetId = botId; quickDraft = ''; botMenuOpen = false; modelMenuOpen = false;
  quickPreview = {
    requestId, botId, botName: bot?.name || botId,
    modelLabel: primary ? primary.modelId.split('/').pop() : '',
    status: 'streaming', step: 'Wysyłanie...', text: '', error: '',
  };
  render();
  try {
    await window.nexusDock.sendQuickCommand({ requestId, botId, botName: bot?.name || botId, primary, mode, prompt });
  } catch (err) {
    quickPreview.status = 'error';
    quickPreview.error = err?.message || 'Nie udało się wysłać polecenia.';
    render();
  }
});

const unsubQuickStream = window.nexusDock.onQuickStream?.(({ requestId, event }) => {
  if (!quickPreview || quickPreview.requestId !== requestId || !event) return;
  if (event.type === 'meta') {
    quickPreview.modelLabel = `${event.provider}/${String(event.modelId || '').split('/').pop()}`;
    updatePreviewDom();
  } else if (event.type === 'tool_step' && event.step?.title) {
    quickPreview.step = event.step.title;
    updatePreviewDom();
  } else if (event.type === 'delta') {
    quickPreview.text = event.replace ? String(event.text || '') : `${quickPreview.text}${event.text || ''}`;
    updatePreviewDom();
  } else if (event.type === 'error') {
    quickPreview.status = 'error'; quickPreview.error = event.message || 'Błąd wykonania.';
    render();
  } else if (event.type === 'done') {
    if (quickPreview.status !== 'error') { quickPreview.status = 'done'; quickPreview.step = 'Gotowe'; }
    render();
  }
});

const unsubSkydiveClosed = window.nexusDock.onSkydiveClosed?.(() => {
  lastRenderKey = ''; rootEl.classList.remove('is-dock-leaving'); rootEl.classList.add('is-dock-returning');
  render(); setTimeout(() => rootEl.classList.remove('is-dock-returning'), 260);
});
const unsubQuick = window.nexusDock.onToggleQuickTask?.((payload) => {
  quickOpen = payload?.open ? true : !quickOpen;
  if (payload?.agentId) { quickTargetId = payload.agentId; lastAgentId = payload.agentId; }
  if (!quickOpen) { botMenuOpen = false; modelMenuOpen = false; }
  else void loadQuickTargets();
  render(quickOpen ? 'quick-input' : undefined);
});
const unsubState = window.nexusDock.onStateUpdate((next) => { currentState = next; render(); });
const unsubSound = window.nexusDock.onPlaySound(({ preset, volume }) => { if (typeof window.nexusPlaySound === 'function') window.nexusPlaySound(preset, volume); });
const tickTimer = setInterval(() => {
  const agents = Array.isArray(currentState.snapshot?.agents) ? currentState.snapshot.agents : [];
  const hasWorking = agents.some((a) => !DONE_STATES.has(String(a.state || a.status || '').toLowerCase()) && !FAILED_STATES.has(String(a.state || a.status || '').toLowerCase()));
  if (recentResultMap.size > 0 || hasWorking || currentState.geminiGuide?.state === 'working') { render(); return; }
  refreshClockText(0);
}, 300);
window.addEventListener('beforeunload', () => { clearInterval(tickTimer); unsubQuickStream?.(); unsubSkydiveClosed?.(); unsubQuick?.(); unsubState?.(); unsubSound?.(); });
void window.nexusDock.getState().then((s) => { currentState = s; render(); }).catch(() => {});
