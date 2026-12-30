// PHANTOM — Dimensional icy-blue & white spectral Ghost mascot (matches references/ghost.gif)
(function initGhostMascot() {
  function mix(a, b, t) {
    const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    const ch = (s) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
    return `#${((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1)}`;
  }

  const GHOST_BODY_D =
    'M50 14C66 14 76 25 77 42L81 58C82 62 79 65 75 63L72 60C72 69 75 76 74 82C73 86 67 86 63 82C60 79 56 80 53 84C50 87 46 87 43 84C40 80 36 80 33 83C29 86 24 85 23 80C22 74 26 68 27 59L23 63C19 65 16 62 18 57L23 42C24 25 34 14 50 14Z';

  window.renderGhostMascot = function renderGhostMascot(color, size) {
    const base = /^#[0-9a-f]{6}$/i.test(String(color || '')) ? String(color) : '#38bdf8';
    const uid = base.replace('#', '');
    const iceWhite = mix(base, '#f0f9ff', 0.82);
    const cyan = mix(base, '#38bdf8', 0.62);
    const deepBlue = mix(base, '#0284c7', 0.68);
    const rim = mix(base, '#bae6fd', 0.72);

    return `<svg class="nx-mascot nx-mascot--ghost" style="--mascot-color:${cyan};--ghost-ice:${iceWhite};--ghost-deep:${deepBlue};overflow:visible!important" width="${size}" height="${size}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <radialGradient id="nx-ga-${uid}" cx="50%" cy="50%" r="52%">
          <stop offset="0%" stop-color="${iceWhite}" stop-opacity="0.72" />
          <stop offset="44%" stop-color="${cyan}" stop-opacity="0.46" />
          <stop offset="100%" stop-color="${deepBlue}" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="nx-gb-${uid}" cx="46%" cy="32%" r="68%">
          <stop offset="0%" stop-color="${iceWhite}" stop-opacity="0.96" />
          <stop offset="42%" stop-color="${cyan}" stop-opacity="0.88" />
          <stop offset="86%" stop-color="${deepBlue}" stop-opacity="0.84" />
          <stop offset="100%" stop-color="${deepBlue}" stop-opacity="0.62" />
        </radialGradient>
        <linearGradient id="nx-gw-${uid}" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="${iceWhite}" stop-opacity="0" />
          <stop offset="45%" stop-color="#e0f2fe" stop-opacity="0.92" />
          <stop offset="55%" stop-color="#ffffff" stop-opacity="0.98" />
          <stop offset="100%" stop-color="${cyan}" stop-opacity="0" />
        </linearGradient>
        <linearGradient id="nx-gs-${uid}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0" />
          <stop offset="46%" stop-color="#e0f2fe" stop-opacity="0.78" />
          <stop offset="54%" stop-color="#ffffff" stop-opacity="0.9" />
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
        </linearGradient>
        <linearGradient id="nx-gt-${uid}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${cyan}" stop-opacity="0.92" />
          <stop offset="65%" stop-color="${iceWhite}" stop-opacity="0.7" />
          <stop offset="100%" stop-color="${cyan}" stop-opacity="0" />
        </linearGradient>
        <radialGradient id="nx-gf-${uid}" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="1" />
          <stop offset="42%" stop-color="#bae6fd" stop-opacity="0.9" />
          <stop offset="100%" stop-color="${cyan}" stop-opacity="0" />
        </radialGradient>
        <clipPath id="nx-gc-${uid}"><path d="${GHOST_BODY_D}" /></clipPath>
      </defs>

      <circle class="nx-ghost-aura" cx="50" cy="50" r="48" fill="url(#nx-ga-${uid})" />
      <circle class="nx-ghost-flash" cx="50" cy="50" r="44" fill="url(#nx-gf-${uid})" />
      <circle class="nx-ghost-ring" cx="50" cy="52" r="34" fill="none" stroke="${iceWhite}" stroke-width="3.6" />

      <g class="nx-ghost-trails" fill="none" stroke-linecap="round">
        <path class="nx-ghost-trail nx-ghost-trail-l" d="M29 76C14 82 12 66 22 58" stroke="url(#nx-gt-${uid})" stroke-width="5.2" />
        <path class="nx-ghost-trail nx-ghost-trail-r" d="M71 76C86 82 88 66 78 58" stroke="url(#nx-gt-${uid})" stroke-width="5.2" />
        <path class="nx-ghost-trail nx-ghost-trail-c" d="M38 80C46 96 66 94 74 78" stroke="url(#nx-gt-${uid})" stroke-width="4.4" />
      </g>

      <g class="nx-ghost-particles">
        <circle class="nx-ghost-pt nx-ghost-pt-1" cx="22" cy="28" r="2.8" fill="${iceWhite}" />
        <circle class="nx-ghost-pt nx-ghost-pt-2" cx="80" cy="26" r="2.6" fill="${cyan}" />
        <circle class="nx-ghost-pt nx-ghost-pt-3" cx="18" cy="72" r="2.5" fill="${cyan}" />
        <circle class="nx-ghost-pt nx-ghost-pt-4" cx="82" cy="72" r="2.7" fill="${iceWhite}" />
      </g>

      <g class="nx-mascot-body">
        <path d="${GHOST_BODY_D}" fill="url(#nx-gb-${uid})" stroke="${rim}" stroke-width="1.6" stroke-linejoin="round" />
        <g clip-path="url(#nx-gc-${uid})">
          <ellipse class="nx-ghost-core" cx="50" cy="58" rx="22" ry="20" fill="${cyan}" opacity="0.52" />
          <rect class="nx-ghost-wave" x="10" y="0" width="80" height="22" fill="url(#nx-gw-${uid})" />
          <rect class="nx-ghost-sheen" x="-40" y="0" width="60" height="100" fill="url(#nx-gs-${uid})" transform="rotate(-22 50 50)" />
        </g>
        <ellipse cx="40" cy="25" rx="9" ry="4.5" transform="rotate(-18 40 25)" fill="#ffffff" opacity="0.5" />
      </g>

      <g class="nx-mascot-eyes">
        <ellipse cx="42" cy="43" rx="3.4" ry="6.2" fill="#0f172a" />
        <ellipse cx="58" cy="43" rx="3.4" ry="6.2" fill="#0f172a" />
        <circle cx="40.9" cy="40.8" r="1.2" fill="#ffffff" opacity="0.92" />
        <circle cx="56.9" cy="40.8" r="1.2" fill="#ffffff" opacity="0.92" />
      </g>
    </svg>`;
  };
})();
