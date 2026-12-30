// HEARTBEAT — Dimensional glossy ruby-red Heart mascot with internal energy core (matches references/heart.gif)
(function initHeartMascot() {
  function mix(a, b, t) {
    const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    const ch = (s) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
    return `#${((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1)}`;
  }

  const HEART_BODY_D =
    'M50 82.5C47.8 82.5 45.6 81.8 43.9 80.5C27.2 67.8 14.2 54.6 14.2 38.5C14.2 26 23.6 17.2 35.2 17.2C42.1 17.2 47.4 20.6 50.2 25.5C53.2 20.6 58.6 17.2 65.4 17.2C76.9 17.2 86.2 26.2 86.2 38.8C86.2 55 72.8 68 56.1 80.6C54.4 81.8 52.2 82.5 50 82.5Z';

  window.renderHeartMascot = function renderHeartMascot(color, size) {
    const base = /^#[0-9a-f]{6}$/i.test(String(color || '')) ? String(color) : '#e11d48';
    const uid = base.replace('#', '');
    const rubyDeep = mix(base, '#2a030b', 0.72);
    const rubyShadow = mix(base, '#7f0a22', 0.56);
    const rubyMid = mix(base, '#e11d48', 0.62);
    const rubyBright = mix(base, '#ff2a62', 0.66);
    const pinkGlow = mix(base, '#ff66a3', 0.76);
    const pinkRim = mix(base, '#fbcfe8', 0.72);
    const coreWhite = '#fff1f6';

    return `<svg class="nx-mascot nx-mascot--heart" style="--mascot-color:${rubyMid};--heart-bright:${rubyBright};--heart-pink:${pinkGlow};--heart-rim:${pinkRim};--heart-deep:${rubyDeep};overflow:visible!important" width="${size}" height="${size}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <radialGradient id="nx-ha-${uid}" cx="50%" cy="48%" r="54%">
          <stop offset="0%" stop-color="${pinkGlow}" stop-opacity="0.82" />
          <stop offset="42%" stop-color="${rubyBright}" stop-opacity="0.48" />
          <stop offset="76%" stop-color="${rubyShadow}" stop-opacity="0.18" />
          <stop offset="100%" stop-color="${rubyDeep}" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="nx-hb-${uid}" cx="38%" cy="32%" r="72%" fx="34%" fy="28%">
          <stop offset="0%" stop-color="${rubyBright}" />
          <stop offset="34%" stop-color="${rubyMid}" />
          <stop offset="72%" stop-color="${rubyShadow}" />
          <stop offset="100%" stop-color="${rubyDeep}" />
        </radialGradient>
        <radialGradient id="nx-hsub-${uid}" cx="50%" cy="48%" r="52%">
          <stop offset="0%" stop-color="${coreWhite}" stop-opacity="0.96" />
          <stop offset="28%" stop-color="${pinkGlow}" stop-opacity="0.84" />
          <stop offset="62%" stop-color="${rubyBright}" stop-opacity="0.48" />
          <stop offset="100%" stop-color="${rubyShadow}" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="nx-hcore-${uid}" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="1" />
          <stop offset="34%" stop-color="${coreWhite}" stop-opacity="0.94" />
          <stop offset="66%" stop-color="${pinkGlow}" stop-opacity="0.62" />
          <stop offset="100%" stop-color="${rubyBright}" stop-opacity="0" />
        </radialGradient>
        <linearGradient id="nx-hr-${uid}" x1="20%" y1="12%" x2="82%" y2="88%">
          <stop offset="0%" stop-color="${pinkRim}" stop-opacity="0.88" />
          <stop offset="44%" stop-color="${rubyBright}" stop-opacity="0.48" />
          <stop offset="100%" stop-color="${rubyDeep}" stop-opacity="0.9" />
        </linearGradient>
        <linearGradient id="nx-hslash-${uid}" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0" />
          <stop offset="32%" stop-color="${pinkGlow}" stop-opacity="0.65" />
          <stop offset="50%" stop-color="#ffffff" stop-opacity="0.98" />
          <stop offset="68%" stop-color="${pinkRim}" stop-opacity="0.72" />
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
        </linearGradient>
        <radialGradient id="nx-hflash-${uid}" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="1" />
          <stop offset="34%" stop-color="${pinkRim}" stop-opacity="0.92" />
          <stop offset="68%" stop-color="${pinkGlow}" stop-opacity="0.48" />
          <stop offset="100%" stop-color="${rubyBright}" stop-opacity="0" />
        </radialGradient>
        <radialGradient id="nx-hwave-${uid}" cx="50%" cy="50%" r="50%">
          <stop offset="52%" stop-color="${rubyBright}" stop-opacity="0" />
          <stop offset="76%" stop-color="${pinkGlow}" stop-opacity="0.72" />
          <stop offset="90%" stop-color="${pinkRim}" stop-opacity="0.95" />
          <stop offset="100%" stop-color="${rubyBright}" stop-opacity="0" />
        </radialGradient>
        <clipPath id="nx-hc-${uid}"><path d="${HEART_BODY_D}" /></clipPath>
      </defs>

      <!-- Ambient Ruby Glow -->
      <circle class="nx-heart-aura" cx="50" cy="48" r="46" fill="url(#nx-ha-${uid})" />

      <!-- Heartburst 3D Energy Wave Disk -->
      <ellipse class="nx-heart-wave" cx="50" cy="54" rx="44" ry="15" fill="url(#nx-hwave-${uid})" stroke="${pinkRim}" stroke-width="2.2" />
      <path class="nx-heart-echo-ring" d="${HEART_BODY_D}" fill="none" stroke="${pinkGlow}" stroke-width="2.6" />

      <!-- Heartburst Radiating Rays & Anamorphic Flare -->
      <g class="nx-heart-rays" stroke="${pinkRim}" stroke-width="2.4" stroke-linecap="round">
        <line x1="50" y1="48" x2="50" y2="2" />
        <line x1="50" y1="48" x2="84" y2="14" />
        <line x1="50" y1="48" x2="96" y2="48" />
        <line x1="50" y1="48" x2="82" y2="82" />
        <line x1="50" y1="48" x2="50" y2="94" />
        <line x1="50" y1="48" x2="18" y2="82" />
        <line x1="50" y1="48" x2="4" y2="48" />
        <line x1="50" y1="48" x2="16" y2="14" />
      </g>
      <g class="nx-heart-flare">
        <ellipse cx="50" cy="50" rx="48" ry="3.8" fill="${pinkRim}" />
        <ellipse cx="50" cy="50" rx="34" ry="1.8" fill="#ffffff" />
      </g>

      <!-- Burst Glowing Particles -->
      <g class="nx-heart-sparks">
        <circle class="nx-heart-pt nx-heart-pt-1" cx="50" cy="48" r="3.4" fill="${coreWhite}" />
        <circle class="nx-heart-pt nx-heart-pt-2" cx="50" cy="48" r="3.1" fill="${pinkGlow}" />
        <circle class="nx-heart-pt nx-heart-pt-3" cx="50" cy="48" r="3.5" fill="${pinkRim}" />
        <circle class="nx-heart-pt nx-heart-pt-4" cx="50" cy="48" r="3.0" fill="${rubyBright}" />
        <circle class="nx-heart-pt nx-heart-pt-5" cx="50" cy="48" r="3.2" fill="${coreWhite}" />
        <circle class="nx-heart-pt nx-heart-pt-6" cx="50" cy="48" r="3.0" fill="${pinkGlow}" />
        <circle class="nx-heart-pt nx-heart-pt-7" cx="50" cy="48" r="2.9" fill="${pinkRim}" />
        <circle class="nx-heart-pt nx-heart-pt-8" cx="50" cy="48" r="3.2" fill="${rubyBright}" />
      </g>

      <!-- Main 3D Glossy Ruby Heart Body -->
      <g class="nx-mascot-body">
        <path d="${HEART_BODY_D}" fill="url(#nx-hb-${uid})" stroke="url(#nx-hr-${uid})" stroke-width="1.6" stroke-linejoin="round" />

        <g clip-path="url(#nx-hc-${uid})">
          <!-- Subsurface pink-red glow -->
          <ellipse class="nx-heart-subsurf" cx="50" cy="48" rx="34" ry="30" fill="url(#nx-hsub-${uid})" />

          <!-- Internal radiating energy filaments -->
          <g class="nx-heart-veins" fill="none" stroke-linecap="round">
            <path d="M50 48Q40 36 28 28" stroke="${pinkRim}" stroke-width="2.1" stroke-dasharray="36" />
            <path d="M50 48Q60 36 72 28" stroke="${pinkRim}" stroke-width="2.1" stroke-dasharray="36" />
            <path d="M50 48Q32 46 18 42" stroke="${pinkGlow}" stroke-width="1.8" stroke-dasharray="36" />
            <path d="M50 48Q68 46 82 42" stroke="${pinkGlow}" stroke-width="1.8" stroke-dasharray="36" />
            <path d="M50 48Q44 62 44 76" stroke="${pinkGlow}" stroke-width="1.7" stroke-dasharray="34" />
            <path d="M50 48Q56 62 56 76" stroke="${pinkGlow}" stroke-width="1.7" stroke-dasharray="34" />
            <path d="M50 48Q50 36 50 24" stroke="#ffffff" stroke-width="1.6" stroke-dasharray="26" />
          </g>

          <!-- Luminous central energy core -->
          <circle class="nx-heart-core" cx="50" cy="49" r="16" fill="url(#nx-hcore-${uid})" />

          <!-- Deep crimson lower-right inner volume shadow -->
          <path d="M86 38C86 58 70 72 50 83C62 70 72 56 73 40C74 32 78 27 82 28C85 30 86 34 86 38Z" fill="${rubyDeep}" opacity="0.48" />

          <!-- Diagonal Power-Pulse reflection slash -->
          <rect class="nx-heart-slash" x="34" y="-12" width="22" height="124" fill="url(#nx-hslash-${uid})" transform="rotate(-42 50 50)" />
        </g>

        <!-- Glossy curved-surface lobe highlights -->
        <g class="nx-heart-gloss" pointer-events="none">
          <path d="M24 36C23 28 28 22 35 22C39 22 41 24 39 26C36 28 31 28 29 33C28 36 25 39 24 36Z" fill="#ffffff" opacity="0.72" />
          <ellipse cx="67" cy="27" rx="6.2" ry="3.2" transform="rotate(26 67 27)" fill="#fff1f6" opacity="0.48" />
          <circle cx="22.5" cy="41.5" r="1.8" fill="#ffffff" opacity="0.62" />
        </g>

        <!-- Crisp outer rim highlight -->
        <path class="nx-heart-rim" d="${HEART_BODY_D}" fill="none" stroke="${pinkRim}" stroke-width="1.2" stroke-linejoin="round" opacity="0.34" />
      </g>

      <!-- Expressive face kept crisp & outside clipPath for 24px readability -->
      <g class="nx-mascot-eyes">
        <ellipse cx="43" cy="46.8" rx="3.1" ry="5.1" fill="#180409" />
        <ellipse cx="57" cy="46.8" rx="3.1" ry="5.1" fill="#180409" />
        <circle cx="42" cy="44.9" r="1.1" fill="#ffffff" opacity="0.92" />
        <circle cx="56" cy="44.9" r="1.1" fill="#ffffff" opacity="0.92" />
      </g>

      <!-- Heartburst Central Flash (on top for full-character illumination) -->
      <circle class="nx-heart-flash" cx="50" cy="49" r="46" fill="url(#nx-hflash-${uid})" />
    </svg>`;
  };
})();
