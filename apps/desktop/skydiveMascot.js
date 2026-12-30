(function (globalScope) {
  'use strict';

  const ASSET_PATHS = Object.freeze({
    idle: 'assets/skydive/skydive-idle.gif',
    active: 'assets/skydive/skydive-active.gif',
  });

  const MASCOT_SVG = [
    '<svg class="sk-mascot-svg" viewBox="0 0 120 120" width="84" height="84" aria-hidden="true">',
    '  <defs>',
    '    <radialGradient id="sk-body-grad" cx="35%" cy="28%" r="72%">',
    '      <stop offset="0%" stop-color="#a5e8ff" />',
    '      <stop offset="36%" stop-color="#45b6fe" />',
    '      <stop offset="76%" stop-color="#2563eb" />',
    '      <stop offset="100%" stop-color="#1e3a8a" />',
    '    </radialGradient>',
    '    <radialGradient id="sk-inner-light" cx="40%" cy="25%" r="52%">',
    '      <stop offset="0%" stop-color="rgba(255,255,255,0.68)" />',
    '      <stop offset="60%" stop-color="rgba(255,255,255,0.14)" />',
    '      <stop offset="100%" stop-color="rgba(255,255,255,0)" />',
    '    </radialGradient>',
    '    <radialGradient id="sk-aura-outer" cx="50%" cy="50%" r="50%">',
    '      <stop offset="0%" stop-color="rgba(56,189,248,0.52)" />',
    '      <stop offset="52%" stop-color="rgba(139,92,246,0.26)" />',
    '      <stop offset="100%" stop-color="rgba(56,189,248,0)" />',
    '    </radialGradient>',
    '    <filter id="sk-soft-glow" x="-50%" y="-50%" width="200%" height="200%">',
    '      <feDropShadow dx="0" dy="0" stdDeviation="6" flood-color="#38bdf8" flood-opacity="0.58" />',
    '      <feDropShadow dx="0" dy="4" stdDeviation="10" flood-color="#8b5cf6" flood-opacity="0.34" />',
    '    </filter>',
    '  </defs>',
    '  <circle class="sk-mascot-aura" cx="60" cy="60" r="54" fill="url(#sk-aura-outer)" />',
    '  <g class="sk-mascot-blob" filter="url(#sk-soft-glow)">',
    '    <path fill="url(#sk-body-grad)" d="',
    '      M60 12 C72 12, 81 18, 86 27 C96 28, 106 37, 106 49',
    '      C106 56, 103 62, 99 67 C104 75, 101 87, 92 93',
    '      C86 97, 79 98, 72 96 C68 104, 58 108, 48 105',
    '      C41 103, 36 98, 33 92 C23 93, 14 85, 14 74',
    '      C14 68, 16 62, 20 58 C14 50, 15 38, 24 31',
    '      C30 26, 37 25, 44 27 C47 18, 53 12, 60 12 Z',
    '    " />',
    '    <path fill="url(#sk-inner-light)" d="',
    '      M60 18 C70 18, 77 23, 81 31 C89 32, 97 39, 97 49',
    '      C97 60, 86 68, 72 68 C52 68, 32 62, 26 48',
    '      C24 41, 27 34, 34 31 C42 27, 50 18, 60 18 Z',
    '    " />',
    '  </g>',
    '  <g class="sk-mascot-symbol" fill="#ffffff">',
    '    <path d="M60 39 C62 50, 70 58, 81 60 C70 62, 62 70, 60 81 C58 70, 50 62, 39 60 C50 58, 58 50, 60 39 Z" />',
    '  </g>',
    '  <circle class="sk-spark sk-spark-1" cx="24" cy="24" r="2.2" fill="#e0f2fe" />',
    '  <circle class="sk-spark sk-spark-2" cx="98" cy="28" r="2.0" fill="#bae6fd" />',
    '  <circle class="sk-spark sk-spark-3" cx="94" cy="92" r="1.8" fill="#7dd3fc" />',
    '</svg>',
  ].join('\n');

  function renderMascotHtml() {
    return [
      `<span class="sk-mascot-media" data-idle-src="${ASSET_PATHS.idle}" data-active-src="${ASSET_PATHS.active}">`,
      '  <img class="sk-mascot-img hidden" alt="" draggable="false" />',
      MASCOT_SVG,
      '</span>',
    ].join('\n');
  }

  function bindOptionalGif(container, mode) {
    if (!container || typeof container.querySelector !== 'function') return;
    const img = container.querySelector('.sk-mascot-img');
    const svg = container.querySelector('.sk-mascot-svg');
    if (!img || !svg) return;
    const isActive = mode && mode !== 'IDLE';
    const src = isActive ? ASSET_PATHS.active : ASSET_PATHS.idle;
    if (img.dataset.triedSrc === src) return;
    img.dataset.triedSrc = src;
    img.onload = () => {
      img.classList.remove('hidden');
      svg.classList.add('hidden');
    };
    img.onerror = () => {
      img.classList.add('hidden');
      svg.classList.remove('hidden');
    };
    img.src = src;
  }

  globalScope.nexusSkydiveMascot = { renderMascotHtml, bindOptionalGif, ASSET_PATHS, MASCOT_SVG };
})(typeof window !== 'undefined' ? window : globalThis);
