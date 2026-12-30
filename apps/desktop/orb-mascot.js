// ORB — Dimensional futuristic energy sphere mascot (inspired by references/ball.gif)
// Preserves the circular silhouette & warm cream eyes of `fuzzy-circle`.
(function initOrbMascot() {
  function safeHex(hex) {
    return /^#[0-9a-f]{6}$/i.test(String(hex || '')) ? String(hex) : '#60a5fa';
  }

  function mix(a, b, t) {
    const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    const ch = (s) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
    return `#${((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1)}`;
  }

  // Deterministic radial spark angles (cyan/white + subtle warm gold accents like frames 21-27)
  const SPARKS = [
    { a: -18, r: 46, size: 2.3, cls: 's1', fill: '#e0f2fe' },
    { a: 28, r: 49, size: 2.1, cls: 's2', fill: '#fde68a' },
    { a: 68, r: 45, size: 2.4, cls: 's3', fill: '#38bdf8' },
    { a: 112, r: 48, size: 2.2, cls: 's4', fill: '#e0f2fe' },
    { a: 152, r: 46, size: 2.4, cls: 's5', fill: '#c084fc' },
    { a: 198, r: 49, size: 2.1, cls: 's6', fill: '#fde68a' },
    { a: 238, r: 45, size: 2.5, cls: 's7', fill: '#7dd3fc' },
    { a: 286, r: 48, size: 2.2, cls: 's8', fill: '#ffffff' },
    { a: 325, r: 47, size: 2.0, cls: 's9', fill: '#a78bfa' },
    { a: 48, r: 44, size: 1.8, cls: 's10', fill: '#ffffff' },
  ];

  function renderSparks() {
    return SPARKS.map((s) => {
      const rad = (s.a * Math.PI) / 180;
      const sx = (50 + Math.cos(rad) * 18).toFixed(1);
      const sy = (50 + Math.sin(rad) * 18).toFixed(1);
      const ex = (50 + Math.cos(rad) * s.r).toFixed(1);
      const ey = (50 + Math.sin(rad) * s.r).toFixed(1);
      const dx = (ex - sx).toFixed(1);
      const dy = (ey - sy).toFixed(1);
      // Small luminous dot + crisp streak along radial vector
      return `<g class="nx-orb-spark nx-orb-spark-${s.cls}" style="--dx:${dx}px;--dy:${dy}px">
        <line x1="${sx}" y1="${sy}" x2="${(50 + Math.cos(rad) * 23).toFixed(1)}" y2="${(50 + Math.sin(rad) * 23).toFixed(1)}" stroke="${s.fill}" stroke-width="${(s.size * 0.7).toFixed(2)}" stroke-linecap="round" opacity="0.9" />
        <circle cx="${sx}" cy="${sy}" r="${(s.size * 0.65).toFixed(2)}" fill="${s.fill}" />
      </g>`;
    }).join('');
  }

  window.renderOrbMascot = function renderOrbMascot(color, size) {
    const base = safeHex(color);
    const uid = base.replace('#', '');

    // Rich blue / cyan / violet plasma palette blended with the bot's avatar color
    const cyan = mix(base, '#38bdf8', 0.62);
    const ice = mix(base, '#e0f2fe', 0.78);
    const violet = mix(base, '#8b5cf6', 0.58);
    const deep = mix(base, '#0b1026', 0.76);
    const rimHi = mix(base, '#bae6fd', 0.7);
    const ringCyan = mix(base, '#22d3ee', 0.66);
    const ringViolet = mix(base, '#a78bfa', 0.55);

    const sparksHtml = renderSparks();

    return `<svg class="nx-mascot nx-mascot--fuzzy-circle nx-mascot--orb" style="--mascot-color:${base};--orb-cyan:${cyan};--orb-ice:${ice};--orb-violet:${violet};--orb-deep:${deep};overflow:visible!important" width="${size}" height="${size}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <radialGradient id="nx-oa-${uid}" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="${cyan}" stop-opacity="0.88" />
          <stop offset="44%" stop-color="${violet}" stop-opacity="0.46" />
          <stop offset="76%" stop-color="${base}" stop-opacity="0.16" />
          <stop offset="100%" stop-color="${deep}" stop-opacity="0" />
        </radialGradient>

        <radialGradient id="nx-os-${uid}" cx="36%" cy="30%" r="72%">
          <stop offset="0%" stop-color="#1e3a8a" stop-opacity="0.72" />
          <stop offset="40%" stop-color="${mix(base, '#172554', 0.65)}" stop-opacity="0.88" />
          <stop offset="78%" stop-color="${deep}" stop-opacity="0.96" />
          <stop offset="100%" stop-color="#050816" stop-opacity="0.98" />
        </radialGradient>

        <radialGradient id="nx-oc-${uid}" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.98" />
          <stop offset="28%" stop-color="${ice}" stop-opacity="0.92" />
          <stop offset="56%" stop-color="${cyan}" stop-opacity="0.68" />
          <stop offset="82%" stop-color="${violet}" stop-opacity="0.28" />
          <stop offset="100%" stop-color="${deep}" stop-opacity="0" />
        </radialGradient>

        <radialGradient id="nx-of-${uid}" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="1" />
          <stop offset="32%" stop-color="#e0f2fe" stop-opacity="0.96" />
          <stop offset="62%" stop-color="${cyan}" stop-opacity="0.62" />
          <stop offset="100%" stop-color="${violet}" stop-opacity="0" />
        </radialGradient>

        <linearGradient id="nx-orim-${uid}" x1="12%" y1="8%" x2="88%" y2="92%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.92" />
          <stop offset="26%" stop-color="${rimHi}" stop-opacity="0.78" />
          <stop offset="58%" stop-color="${violet}" stop-opacity="0.58" />
          <stop offset="86%" stop-color="${cyan}" stop-opacity="0.75" />
          <stop offset="100%" stop-color="#e0f2fe" stop-opacity="0.88" />
        </linearGradient>

        <linearGradient id="nx-osheen-${uid}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0" />
          <stop offset="44%" stop-color="${ice}" stop-opacity="0.45" />
          <stop offset="52%" stop-color="#ffffff" stop-opacity="0.82" />
          <stop offset="60%" stop-color="${cyan}" stop-opacity="0.32" />
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
        </linearGradient>

        <linearGradient id="nx-orig1-${uid}" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="${ringCyan}" stop-opacity="0.95" />
          <stop offset="50%" stop-color="#ffffff" stop-opacity="0.95" />
          <stop offset="100%" stop-color="${ringViolet}" stop-opacity="0.9" />
        </linearGradient>

        <linearGradient id="nx-orig2-${uid}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${ringViolet}" stop-opacity="0.95" />
          <stop offset="50%" stop-color="${ice}" stop-opacity="0.95" />
          <stop offset="100%" stop-color="${cyan}" stop-opacity="0.92" />
        </linearGradient>

        <linearGradient id="nx-oflr-${uid}" x1="0%" y1="50%" x2="100%" y2="50%">
          <stop offset="0%" stop-color="${cyan}" stop-opacity="0" />
          <stop offset="35%" stop-color="${ice}" stop-opacity="0.85" />
          <stop offset="50%" stop-color="#ffffff" stop-opacity="1" />
          <stop offset="65%" stop-color="${ice}" stop-opacity="0.85" />
          <stop offset="100%" stop-color="${cyan}" stop-opacity="0" />
        </linearGradient>

        <filter id="nx-obloom-${uid}" x="-55%" y="-55%" width="210%" height="210%">
          <feGaussianBlur in="SourceGraphic" stdDeviation="2.2" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>

        <clipPath id="nx-oclip-${uid}">
          <circle cx="50" cy="50" r="33.5" />
        </clipPath>
      </defs>

      <!-- Ambient energy aura -->
      <circle class="nx-orb-aura" cx="50" cy="50" r="48" fill="url(#nx-oa-${uid})" />

      <!-- Back halves of orbital rings (behind the sphere for 3D depth) -->
      <g class="nx-orb-ring-group nx-orb-ring-1" fill="none" stroke-linecap="round">
        <path class="nx-orb-arc-back" d="M 8 50 A 42 15 0 0 1 92 50" stroke="url(#nx-orig1-${uid})" stroke-width="2.2" opacity="0.52" />
      </g>
      <g class="nx-orb-ring-group nx-orb-ring-2" fill="none" stroke-linecap="round">
        <path class="nx-orb-arc-back" d="M 9 50 A 41 14 0 0 1 91 50" stroke="url(#nx-orig2-${uid})" stroke-width="2.0" opacity="0.48" />
      </g>
      <g class="nx-orb-ring-group nx-orb-ring-3" fill="none" stroke-linecap="round">
        <path class="nx-orb-arc-back" d="M 5 50 A 45 11.5 0 0 1 95 50" stroke="${ringCyan}" stroke-width="1.8" opacity="0.46" />
      </g>

      <!-- Supernova expanding shockwave ring -->
      <circle class="nx-orb-wave" cx="50" cy="50" r="33" fill="none" stroke="${ice}" stroke-width="3.6" />

      <!-- Radial supernova burst particles -->
      <g class="nx-orb-sparks">${sparksHtml}</g>

      <!-- Main dimensional crystal/glass sphere -->
      <g class="nx-orb-sphere">
        <!-- Dark translucent glass shell base -->
        <circle cx="50" cy="50" r="34.5" fill="url(#nx-os-${uid})" />

        <!-- Internal plasma chamber (clipped cleanly to sphere) -->
        <g clip-path="url(#nx-oclip-${uid})">
          <!-- Swirling plasma filaments (counter-rotate vs outer rings) -->
          <g class="nx-orb-plasma-a">
            <ellipse cx="50" cy="50" rx="28" ry="13" fill="none" stroke="${cyan}" stroke-width="3.6" opacity="0.88" transform="rotate(-22 50 50)" />
            <path d="M22 52 C32 32, 62 30, 78 48 C68 68, 38 72, 22 52 Z" fill="none" stroke="${violet}" stroke-width="4.2" opacity="0.82" />
            <path d="M26 42 C42 26, 58 64, 74 44" fill="none" stroke="${ice}" stroke-width="2.2" stroke-linecap="round" opacity="0.92" />
            <path d="M28 60 C44 40, 56 76, 72 56" fill="none" stroke="${cyan}" stroke-width="2.4" stroke-linecap="round" opacity="0.85" />
          </g>
          <g class="nx-orb-plasma-b">
            <ellipse cx="50" cy="50" rx="26" ry="11" fill="none" stroke="${violet}" stroke-width="3.2" opacity="0.84" transform="rotate(38 50 50)" />
            <path d="M32 24 C56 38, 42 62, 68 74" fill="none" stroke="${ice}" stroke-width="2.1" stroke-linecap="round" opacity="0.9" />
            <path d="M68 24 C44 42, 58 60, 30 74" fill="none" stroke="${ringCyan}" stroke-width="2.5" stroke-linecap="round" opacity="0.86" />
          </g>

          <!-- Volumetric inner plasma core -->
          <circle class="nx-orb-core" cx="50" cy="50" r="24" fill="url(#nx-oc-${uid})" />

          <!-- Moving diagonal crystal sheen reflection -->
          <rect class="nx-orb-sheen" x="-42" y="2" width="46" height="96" fill="url(#nx-osheen-${uid})" transform="rotate(-24 50 50)" />
        </g>

        <!-- Fresnel refraction rim & glass highlights -->
        <circle class="nx-orb-rim" cx="50" cy="50" r="34.5" fill="none" stroke="url(#nx-orim-${uid})" stroke-width="2.4" />
        <circle cx="50" cy="50" r="31.2" fill="none" stroke="${ice}" stroke-width="0.9" stroke-opacity="0.34" />
        <path class="nx-orb-glint" d="M 27 33 A 26 26 0 0 1 56 20" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" opacity="0.62" />
        <ellipse cx="36" cy="27" rx="7.5" ry="3.2" transform="rotate(-28 36 27)" fill="#ffffff" opacity="0.72" />
        <path d="M 40 79 A 24 24 0 0 0 68 68" fill="none" stroke="${cyan}" stroke-width="2.2" stroke-linecap="round" opacity="0.48" />

        <!-- Mascot identity: iconic warm cream eyes glowing inside the orb -->
        <g class="nx-mascot-eyes nx-orb-eyes">
          <ellipse cx="42" cy="49.5" rx="3.9" ry="5.6" fill="#fde68a" opacity="0.32" />
          <ellipse cx="58" cy="49.5" rx="3.9" ry="5.6" fill="#fde68a" opacity="0.32" />
          <ellipse cx="42" cy="49.5" rx="2.8" ry="4.4" fill="#fff7e8" />
          <ellipse cx="58" cy="49.5" rx="2.8" ry="4.4" fill="#fff7e8" />
          <circle cx="41.2" cy="48.1" r="1.05" fill="#ffffff" />
          <circle cx="57.2" cy="48.1" r="1.05" fill="#ffffff" />
        </g>
      </g>

      <!-- Front halves of orbital rings (in front of sphere for true 3D wrap) -->
      <g class="nx-orb-ring-group nx-orb-ring-1" fill="none" stroke-linecap="round" filter="url(#nx-obloom-${uid})">
        <path class="nx-orb-arc-front" d="M 92 50 A 42 15 0 0 1 8 50" stroke="url(#nx-orig1-${uid})" stroke-width="2.8" />
        <circle cx="88" cy="54" r="2.2" fill="#ffffff" />
      </g>
      <g class="nx-orb-ring-group nx-orb-ring-2" fill="none" stroke-linecap="round" filter="url(#nx-obloom-${uid})">
        <path class="nx-orb-arc-front" d="M 91 50 A 41 14 0 0 1 9 50" stroke="url(#nx-orig2-${uid})" stroke-width="2.5" />
        <circle cx="14" cy="55" r="2.0" fill="${ice}" />
      </g>
      <g class="nx-orb-ring-group nx-orb-ring-3" fill="none" stroke-linecap="round" filter="url(#nx-obloom-${uid})">
        <path class="nx-orb-arc-front" d="M 95 50 A 45 11.5 0 0 1 5 50" stroke="${ringCyan}" stroke-width="2.2" />
      </g>

      <!-- Supernova core flash & anamorphic flare streak -->
      <circle class="nx-orb-flash" cx="50" cy="50" r="38" fill="url(#nx-of-${uid})" />
      <ellipse class="nx-orb-flare" cx="50" cy="50" rx="64" ry="4.5" fill="url(#nx-oflr-${uid})" />
    </svg>`;
  };
})();
