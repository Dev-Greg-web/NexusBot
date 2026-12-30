// Exact NEXUS mascot SVG paths for the standalone Electron Agent Dock (no letter circles)
const MASCOT_PATHS = {
  cloud: {
    d: 'M26 70C15 70 9 62.5 11 53.5C12.3 47.4 17.5 43.2 23.5 42.6C24.5 31.5 33.8 24 45.2 24.5C52.6 24.8 58.9 28.9 62.4 35C65.1 33.8 68.2 33.5 71.2 34.4C77.8 36.2 81.4 42.1 80.7 48.2C86.2 50 90 54.9 89.3 61.1C88.5 67.3 82.8 71.5 74.5 71.5C64.2 71.5 37.2 70 26 70Z',
    eyes: [[43, 52.5], [57, 51.8]],
  },
  droplet: {
    d: 'M48.6 15.5C50.4 13.5 53.6 13.9 54.9 16.3C62.5 30.4 79.5 47.4 79.5 62.8C79.5 78.6 66.2 88.2 50 88.2C33.8 88.2 20.5 78.4 20.5 62C20.5 46.8 39.2 26.2 48.6 15.5Z',
    eyes: [[43.5, 61.5], [56.5, 61]],
  },
  star: {
    d: 'M46.2 14.2C48.1 10.4 51.9 10.4 53.8 14.2L60.8 29.2C62.1 32.0 64.4 33.8 67.5 34.4L85.4 37.6C90.0 38.4 91.5 43.2 88.2 46.5L76.4 58.2C74.0 60.6 73.1 63.8 73.8 67.2L75.4 81.8C76.0 86.7 72.1 89.8 67.6 87.8L54.4 81.2C51.5 79.8 48.5 79.8 45.6 81.2L32.4 87.8C27.9 89.8 24.0 86.7 24.6 81.8L26.2 67.2C26.9 63.8 26.0 60.6 23.6 58.2L11.8 46.5C8.5 43.2 10.0 38.4 14.6 37.6L32.5 34.4C35.6 33.8 37.9 32.0 39.2 29.2L46.2 14.2Z',
    eyes: [[42.8, 49.0], [57.2, 49.0]],
  },
  heart: {
    d: 'M50 82.5C47.8 82.5 45.6 81.8 43.9 80.5C27.2 67.8 14.2 54.6 14.2 38.5C14.2 26 23.6 17.2 35.2 17.2C42.1 17.2 47.4 20.6 50.2 25.5C53.2 20.6 58.6 17.2 65.4 17.2C76.9 17.2 86.2 26.2 86.2 38.8C86.2 55 72.8 68 56.1 80.6C54.4 81.8 52.2 82.5 50 82.5Z',
    eyes: [[43, 46.8], [57, 46.8]],
  },
  lightning: {
    d: 'M56.5 14C61.5 14 64.8 19.2 62.8 23.8L56.8 37.5C56 39.4 57.4 41.5 59.5 41.5H72.2C78.2 41.5 81.4 48.6 77.4 53.1L46.5 86.2C42.5 90.5 35.2 86.9 36.2 81.1L39.6 62.2C40 60 38.3 58 36 58H26.5C20.8 58 17.5 51.4 21 46.8L43.2 18.2C45.7 15 49.5 14 56.5 14Z',
    eyes: [[44.5, 48.5], [56.5, 47.5]],
  },
  flame: {
    d: 'M50 89C29 89 17 75 18 57C18 47 21 39 24 34C27 37 30 41 33 41C37 31 43 18 49 10C55 19 62 32 67 42C70 40 74 37 77 36C80 43 83 51 82 60C81 76 69 89 50 89Z',
    eyes: [[41.5, 66.5], [58.5, 66.5]],
  },
  ghost: {
    d: 'M50 15.5C68.5 15.5 81 28.8 81 47.5V74.5C81 80.5 74.8 84.5 69.5 81.5C66.5 79.8 63 80.2 60.5 82.5C57.5 85.2 52.8 85.2 49.8 82.5C47.5 80.5 43.8 80.5 41.5 82.5C38.5 85.2 33.8 85.2 30.8 82.5C25.5 78 19 80.5 19 74.5V47.5C19 28.8 31.5 15.5 50 15.5Z',
    eyes: [[42, 48], [58, 48]],
  },
  leaf: {
    d: 'M78 18C52 18 28 32 22 56C19.5 66 23 76 31 82C55 82 78 66 82 40C83.5 30 82 22 78 18Z',
    eyes: [[44, 54], [58, 52]],
  },
  'fuzzy-circle': {
    d: 'M50 15C70.5 15 85 29.5 85 50C85 70.5 70.5 85 50 85C29.5 85 15 70.5 15 50C15 29.5 29.5 15 50 15Z',
    eyes: [[41.5, 49], [58.5, 49.5]],
    fuzzy: true,
  },
  'fuzzy-square': {
    d: 'M32 17H68C77 17 83 23 83 32V68C83 77 77 83 68 83H32C23 83 17 77 17 68V32C17 23 23 17 32 17Z',
    eyes: [[41.5, 49.5], [58.5, 49.5]],
    fuzzy: true,
  },
  'fuzzy-diamond': {
    d: 'M44.5 16.5C47.8 12.6 53.8 12.8 56.9 16.9L83.2 44.5C86.6 48 86.5 53.6 83 57L56.5 83.2C53 86.7 47.2 86.6 43.8 83L17.2 56.5C13.7 53 13.7 47.2 17.2 43.6L44.5 16.5Z',
    eyes: [[41.5, 48.5], [58.5, 50]],
    fuzzy: true,
  },
  'fuzzy-triangle': {
    d: 'M42.8 18.8C46.2 13 54.4 13 57.8 18.8L83.2 63.2C86.6 69.2 82.4 76.8 75.5 76.8H25.2C18.2 76.8 14 69.2 17.4 63.2L42.8 18.8Z',
    eyes: [[42, 52.5], [58, 52.5]],
    fuzzy: true,
  },
  'fuzzy-hexagon': {
    d: 'M32 19H68C73 19 77.2 21.8 79.4 26.2L89 45C91 48.8 91 53.2 89 57L79.4 75.8C77.2 80.2 73 83 68 83H32C27 83 22.8 80.2 20.6 75.8L11 57C9 53.2 9 48.8 11 45L20.6 26.2C22.8 21.8 27 19 32 19Z',
    eyes: [[41.2, 51], [58.8, 51]],
    fuzzy: true,
  },
  'fuzzy-pentagon': {
    d: 'M44.2 15.5C47.6 13 52.4 13 55.8 15.5L83 35.8C86.2 38.2 87.6 42.3 86.4 46.2L76 76.5C74.7 80.4 71.1 83 67 83H33C28.9 83 25.3 80.4 24 76.5L13.6 46.2C12.4 42.3 13.8 38.2 17 35.8L44.2 15.5Z',
    eyes: [[42.5, 50.5], [57.5, 50.2]],
    fuzzy: true,
  },
  'fuzzy-oval': {
    d: 'M28 24C44 16 70 19 80 35C90 51 82 73 65 81C47 89 23 82 16 65C9 48 14 31 28 24Z',
    eyes: [[41.5, 51], [58.2, 48.8]],
    fuzzy: true,
  },
  'fuzzy-capsule': {
    d: 'M34 16H66C76 16 84 24 84 34V66C84 76 76 84 66 84H34C24 84 16 76 16 66V34C16 24 24 16 34 16Z',
    eyes: [[42, 49], [58, 49]],
    fuzzy: true,
  },
  'fuzzy-cloud': {
    d: 'M26 70C15 70 9 62.5 11 53.5C12.3 47.4 17.5 43.2 23.5 42.6C24.5 31.5 33.8 24 45.2 24.5C52.6 24.8 58.9 28.9 62.4 35C65.1 33.8 68.2 33.5 71.2 34.4C77.8 36.2 81.4 42.1 80.7 48.2C86.2 50 90 54.9 89.3 61.1C88.5 67.3 82.8 71.5 74.5 71.5C64.2 71.5 37.2 70 26 70Z',
    eyes: [[43, 52.5], [57, 51.8]],
    fuzzy: true,
  },
};

function safeHex(hex) {
  return /^#[0-9a-f]{6}$/i.test(String(hex || '')) ? String(hex) : '#60a5fa';
}

function mixHex(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (s) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
  return `#${((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1)}`;
}

function elementalExtras(shapeKey, color, isFuzzy) {
  if (shapeKey === 'lightning') {
    return `<circle class="nx-bolt-aura" cx="50" cy="50" r="42" fill="${color}" />
    <circle class="nx-shockwave" cx="50" cy="50" r="32" fill="none" stroke="#38bdf8" stroke-width="2.4" />
    <g class="nx-fx" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <path class="nx-bolt nx-bolt-1" d="M22 24L4 36L16 44L-10 60M4 36L-6 26" stroke="#e0f2fe" stroke-width="2.2" stroke-dasharray="90" />
      <path class="nx-bolt nx-bolt-2" d="M78 18L100 30L86 42L114 58M100 30L110 18" stroke="#38bdf8" stroke-width="2.2" stroke-dasharray="100" />
      <path class="nx-bolt nx-bolt-3" d="M58 80L72 94L62 104L82 118M72 94L84 90" stroke="#ffffff" stroke-width="2" stroke-dasharray="85" />
    </g>
    <g class="nx-fx">
      <circle class="nx-spark-dot nx-dot-1" cx="20" cy="20" r="2.6" fill="#e0f2fe" />
      <circle class="nx-spark-dot nx-dot-2" cx="84" cy="18" r="2.4" fill="#38bdf8" />
      <circle class="nx-spark-dot nx-dot-3" cx="18" cy="80" r="2.2" fill="#ffffff" />
      <circle class="nx-spark-dot nx-dot-4" cx="82" cy="82" r="2.5" fill="#e0f2fe" />
    </g>`;
  }
  if (shapeKey === 'droplet') {
    const uid = color.replace('#', '');
    return `<defs>
      <radialGradient id="nx-dg-${uid}" cx="50%" cy="42%" r="58%">
        <stop offset="0%" stop-color="#e0f2fe" stop-opacity="0.92" />
        <stop offset="50%" stop-color="${color}" stop-opacity="1" />
        <stop offset="100%" stop-color="#0f172a" stop-opacity="0.52" />
      </radialGradient>
    </defs>
    <path d="${MASCOT_PATHS.droplet.d}" fill="url(#nx-dg-${uid})" stroke="rgba(224,242,254,0.6)" stroke-width="2" />
    <ellipse class="nx-spec" cx="37" cy="46" rx="6.5" ry="13.5" transform="rotate(-18 37 46)" fill="rgba(255,255,255,0.68)" />
    <g class="nx-fx" fill="none" stroke-linecap="round">
      <ellipse class="nx-ripple nx-ripple-1" cx="50" cy="87" rx="22" ry="8" stroke="#e0f2fe" stroke-width="4.8" />
      <ellipse class="nx-ripple nx-ripple-2" cx="50" cy="87" rx="22" ry="8" stroke="#7dd3fc" stroke-width="4.2" />
    </g>
    <g class="nx-fx">
      <circle class="nx-splash nx-splash-1" cx="30" cy="78" r="5.6" fill="#bae6fd" />
      <circle class="nx-splash nx-splash-2" cx="70" cy="78" r="5.4" fill="#e0f2fe" />
      <circle class="nx-splash nx-splash-3" cx="24" cy="66" r="4.8" fill="#ffffff" />
      <circle class="nx-splash nx-splash-4" cx="76" cy="66" r="4.6" fill="#bae6fd" />
      <circle class="nx-droplet-spark nx-droplet-spark-1" cx="22" cy="56" r="4.2" fill="#e0f2fe" />
      <circle class="nx-droplet-spark nx-droplet-spark-2" cx="78" cy="54" r="3.8" fill="#ffffff" />
    </g>`;
  }
  if (shapeKey === 'heart') {
    return `<path class="nx-heart-echo nx-heart-echo-1" d="${MASCOT_PATHS.heart.d}" fill="none" stroke="${color}" stroke-width="2.4" />
    <path class="nx-heart-echo nx-heart-echo-2" d="${MASCOT_PATHS.heart.d}" fill="none" stroke="#fbcfe8" stroke-width="1.8" />
    <ellipse class="nx-spec" cx="34" cy="32" rx="9" ry="5" transform="rotate(-28 34 32)" fill="rgba(255,255,255,0.55)" />`;
  }
  if (shapeKey === 'leaf') {
    return `<g class="nx-fx" fill="none" stroke="rgba(255,255,255,0.34)" stroke-width="1.8" stroke-linecap="round">
      <path d="M32 80C44 62 58 44 76 22" />
      <path d="M48 60L36 52M58 48L46 40M56 54L68 50" />
    </g>
    <ellipse class="nx-spec" cx="50" cy="38" rx="10" ry="4" transform="rotate(-38 50 38)" fill="rgba(255,255,255,0.46)" />
    <g class="nx-fx" fill="none" stroke="#a7f3d0" stroke-width="2.2" stroke-linecap="round">
      <path class="nx-breeze nx-breeze-1" d="M-12 30C12 16 32 24 52 12" stroke-dasharray="72" />
      <path class="nx-breeze nx-breeze-2" d="M-8 66C18 82 44 72 72 86" stroke-dasharray="84" />
    </g>`;
  }
  if (isFuzzy) {
    return `<circle class="nx-fuzzy-aura" cx="50" cy="50" r="42" fill="${color}" />
    <circle class="nx-fuzzy-ring" cx="50" cy="50" r="34" fill="none" stroke="${color}" stroke-width="2.2" />
    <ellipse class="nx-spec" cx="42" cy="32" rx="11" ry="5" transform="rotate(-14 42 32)" fill="rgba(255,255,255,0.36)" />
    <g class="nx-fx">
      <circle class="nx-fuzzy-orbit nx-orbit-1" cx="6" cy="50" r="3.2" fill="#fff7e8" />
      <circle class="nx-fuzzy-orbit nx-orbit-2" cx="94" cy="50" r="2.8" fill="${color}" />
    </g>`;
  }
  return '';
}

function renderLeafMascot(color, size) {
  const uid = color.replace('#', '');
  const hi = mixHex(color, '#a7f3d0', 0.48), core = mixHex(color, '#34d399', 0.52), rim = mixHex(color, '#6ee7b7', 0.34);
  const mid = mixHex(color, '#071710', 0.34), sh = mixHex(color, '#040c09', 0.62), deep = mixHex(color, '#020604', 0.84);
  const d = 'M36 91.5C34.7 91.2 34 89.9 34.5 88.4C36.4 83.2 38 78.6 39.2 74.8C30.4 72.8 23.6 67.6 19.6 61.2L22.6 58.6L17.4 55.6C16.2 51.8 15.8 47.8 16.8 43.8L20.4 42.4L17 38.6C18.6 34.2 21.4 30.2 25 26.6L28.8 27.2L27.8 23.2C32.2 19.2 37.6 16 43.6 13.5L46.8 15.2L47.8 11.6C52.6 10 57.4 9.2 61.8 9.2C62.8 13.6 62.6 18.6 61.8 23.6L65.2 25L62.8 28.6C66 33.4 68 38.6 68.8 44L72 45.6L68.8 48.8C68.6 54.2 66.8 59.4 64 64L66.8 66.4L62 68.2C58 72.8 52.8 75.8 46.8 76.8L48 74.2C45.4 75.2 43.4 75.7 42.2 76C41 80.5 39.4 85.4 37.5 90.4C37.2 91.2 36.6 91.6 36 91.5Z';
  const v = [
    'M42.5 67C35 63.8 28.2 59.6 22 54.8M42.5 67C50.4 64.8 57.6 61.2 64.2 56.2',
    'M45.2 56.2C36.2 52.2 28.2 47 20.8 41.2M45.2 56.2C54 53 61.6 48.4 68 42.6',
    'M48.4 44.8C39.6 40.8 32 35.4 25.2 29.2M48.4 44.8C56.8 41.2 63.2 36.2 67 30',
    'M52 33.6C44.8 29.8 38.6 25 33.4 19.6M52 33.6C58.2 30.2 62 25.8 64.2 20.8',
    'M55.8 22.8C50.8 20.2 46.8 17 43.8 13.6M55.8 22.8C59.4 20.4 61.2 17.6 62.4 14.6',
  ];
  const midD = 'M38.2 87.2C40.2 79.4 41.8 71.8 44.6 58.6C47.8 43.8 53.6 27.6 61.4 11';
  return `<svg class="nx-mascot nx-mascot--leaf" style="--mascot-color:${color};--leaf-hi:${hi};--leaf-core:${core};--leaf-rim:${rim};overflow:visible!important" width="${size}" height="${size}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <radialGradient id="nx-la-${uid}" cx="48%" cy="48%" r="52%"><stop offset="0%" stop-color="${core}" stop-opacity="0.92" /><stop offset="48%" stop-color="${sh}" stop-opacity="0.44" /><stop offset="100%" stop-color="${deep}" stop-opacity="0" /></radialGradient>
      <radialGradient id="nx-lb-${uid}" cx="44%" cy="40%" r="64%"><stop offset="0%" stop-color="${mid}" /><stop offset="56%" stop-color="${sh}" /><stop offset="100%" stop-color="${deep}" /></radialGradient>
      <radialGradient id="nx-lcg-${uid}" cx="47%" cy="46%" r="52%"><stop offset="0%" stop-color="#ecfdf5" stop-opacity="0.92" /><stop offset="32%" stop-color="${hi}" stop-opacity="0.72" /><stop offset="68%" stop-color="${core}" stop-opacity="0.34" /><stop offset="100%" stop-color="${sh}" stop-opacity="0" /></radialGradient>
      <linearGradient id="nx-lr-${uid}" x1="18%" y1="10%" x2="84%" y2="88%"><stop offset="0%" stop-color="${rim}" stop-opacity="0.42" /><stop offset="52%" stop-color="${sh}" stop-opacity="0.28" /><stop offset="100%" stop-color="${deep}" stop-opacity="0.82" /></linearGradient>
      <linearGradient id="nx-ls-${uid}" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0" /><stop offset="44%" stop-color="${hi}" stop-opacity="0.52" /><stop offset="54%" stop-color="#ffffff" stop-opacity="0.72" /><stop offset="66%" stop-color="${core}" stop-opacity="0.22" /><stop offset="100%" stop-color="#ffffff" stop-opacity="0" /></linearGradient>
      <clipPath id="nx-lc-${uid}"><path d="${d}" /></clipPath>
    </defs>
    <ellipse class="nx-leaf-aura" cx="46" cy="49" rx="46" ry="50" fill="url(#nx-la-${uid})" />
    <circle class="nx-leaf-ring" cx="46" cy="49" r="36" fill="none" stroke="${hi}" stroke-width="3.2" />
    <g class="nx-leaf-motes"><circle class="nx-leaf-mote nx-leaf-mote-1" cx="24" cy="30" r="2.8" fill="#ecfdf5" /><circle class="nx-leaf-mote nx-leaf-mote-2" cx="72" cy="24" r="2.5" fill="${hi}" /><circle class="nx-leaf-mote nx-leaf-mote-3" cx="20" cy="64" r="2.4" fill="${core}" /><circle class="nx-leaf-mote nx-leaf-mote-4" cx="72" cy="62" r="2.7" fill="#d1fae5" /></g>
    <g class="nx-mascot-body">
      <path d="${d}" fill="url(#nx-lb-${uid})" stroke="url(#nx-lr-${uid})" stroke-width="1.25" stroke-linejoin="round" />
      <g clip-path="url(#nx-lc-${uid})">
        <ellipse class="nx-leaf-core" cx="46" cy="46" rx="31" ry="36" fill="url(#nx-lcg-${uid})" />
        <ellipse class="nx-leaf-subsurf" cx="46" cy="44" rx="22" ry="28" fill="${core}" />
        <g class="nx-leaf-veins" fill="none" stroke-linecap="round" stroke-linejoin="round">
          <path d="${midD}" stroke="${deep}" stroke-width="2.1" opacity="0.78" />
          ${v.map((p, i) => `<path d="${p}" stroke="${deep}" stroke-width="${(1.2 - i * 0.1).toFixed(2)}" opacity="${(0.68 - i * 0.05).toFixed(2)}" />`).join('')}
        </g>
        <g class="nx-leaf-vein-glow" fill="none" stroke-linecap="round" stroke-linejoin="round">
          <path class="nx-leaf-midrib-glow" d="${midD}" stroke="#ecfdf5" stroke-width="2.2" stroke-dasharray="86" stroke-dashoffset="86" />
          ${v.map((p, i) => `<path class="nx-leaf-vein-p${i + 1}" d="${p}" stroke="${i < 2 ? '#d1fae5' : hi}" stroke-width="${(1.5 - i * 0.1).toFixed(2)}" stroke-dasharray="32" stroke-dashoffset="32" />`).join('')}
        </g>
        <rect class="nx-leaf-sheen" x="-56" y="-4" width="104" height="110" fill="url(#nx-ls-${uid})" transform="rotate(-22 50 50)" />
      </g>
      <path class="nx-leaf-rim" d="${d}" fill="none" stroke="${rim}" stroke-width="1.15" stroke-linejoin="round" opacity="0.22" />
    </g>
    <g class="nx-mascot-eyes">
      <ellipse cx="40.8" cy="49.5" rx="3.1" ry="5.5" fill="#0b0f14" />
      <ellipse cx="53.6" cy="49.5" rx="3.1" ry="5.5" fill="#0b0f14" />
      <circle cx="39.8" cy="47.6" r="1.1" fill="#ffffff" opacity="0.94" />
      <circle cx="52.6" cy="47.6" r="1.1" fill="#ffffff" opacity="0.94" />
    </g>
  </svg>`;
}

function renderFlameMascot(color, size) {
  const uid = color.replace('#', '');
  const hi = mixHex(color, '#fef08a', 0.42), core = mixHex(color, '#fef9c3', 0.72), sh = mixHex(color, '#1c0a04', 0.36);
  const outerD = MASCOT_PATHS.flame.d;
  const coreD = 'M50 81C41 81 36 74 37 66C37 63 38 61 39 60C41 62 43 63 44 63C46 58 48 54 50 51C52 54 54 58 56 63C57 63 59 62 61 60C62 61 63 63 63 66C64 74 59 81 50 81Z';
  const [[lx, ly], [rx, ry]] = MASCOT_PATHS.flame.eyes;
  return `<svg class="nx-mascot nx-mascot--flame" style="--mascot-color:${color};--flame-hi:${hi};--flame-core:${core};overflow:visible!important" width="${size}" height="${size}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs><radialGradient id="nx-fa-${uid}" cx="50%" cy="60%" r="52%"><stop offset="0%" stop-color="${hi}" stop-opacity="0.72" /><stop offset="48%" stop-color="${color}" stop-opacity="0.38" /><stop offset="100%" stop-color="${color}" stop-opacity="0" /></radialGradient><linearGradient id="nx-fb-${uid}" x1="50%" y1="8%" x2="50%" y2="92%"><stop offset="0%" stop-color="${hi}" /><stop offset="38%" stop-color="${color}" /><stop offset="100%" stop-color="${sh}" /></linearGradient><radialGradient id="nx-fc-${uid}" cx="50%" cy="66%" r="56%"><stop offset="0%" stop-color="${core}" /><stop offset="72%" stop-color="${hi}" /><stop offset="100%" stop-color="${color}" stop-opacity="0.18" /></radialGradient></defs>
    <circle class="nx-flame-aura" cx="50" cy="60" r="46" fill="url(#nx-fa-${uid})" />
    <ellipse class="nx-flame-ring" cx="50" cy="76" rx="28" ry="12" fill="none" stroke="${hi}" stroke-width="3.2" />
    <g class="nx-mascot-body">
      <path class="nx-flame-outer" d="${outerD}" fill="url(#nx-fb-${uid})" stroke="${hi}" stroke-opacity="0.22" stroke-width="1.2" stroke-linejoin="round" />
      <path class="nx-flame-core" d="${coreD}" fill="url(#nx-fc-${uid})" />
    </g>
    <g class="nx-fx"><circle class="nx-ember nx-ember-1" cx="28" cy="44" r="2.7" fill="${core}" /><circle class="nx-ember nx-ember-2" cx="72" cy="40" r="2.4" fill="${hi}" /><circle class="nx-ember nx-ember-3" cx="51" cy="24" r="2.2" fill="${core}" /></g>
    <g class="nx-mascot-eyes"><ellipse cx="${lx}" cy="${ly}" rx="3.7" ry="6" fill="#18120e" /><ellipse cx="${rx}" cy="${ry}" rx="3.7" ry="6" fill="#18120e" /></g>
  </svg>`;
}

function renderCloudMascot(color, size) {
  const uid = color.replace('#', '');
  const hi = mixHex(color, '#f8fcff', 0.84), mid = mixHex(color, '#e6f2fc', 0.54), sh = mixHex(color, '#64748b', 0.36), deep = mixHex(color, '#334155', 0.42), aura = mixHex(color, '#bae6fd', 0.45);
  const d = 'M24 72C14.5 72 8.5 65 10.5 56.5C11.8 50.8 16.2 46.8 21.8 46C22.4 40 26 35.6 31.2 34.4C34.2 26.8 41.2 22.8 49.4 23.8C56.8 24.6 62.2 29.2 64.4 34.8C67.4 33.4 71.2 33.6 74.6 35.4C79.4 38 81.6 43.2 80.8 48.2C86.2 50 90.2 55.2 89.2 61.6C88.2 68 82.6 72 74.2 72Z';
  return `<svg class="nx-mascot nx-mascot--cloud" style="--mascot-color:${color};--cloud-hi:${hi};--cloud-aura:${aura};overflow:visible!important" width="${size}" height="${size}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs><radialGradient id="nx-ca-${uid}" cx="50%" cy="52%" r="50%"><stop offset="0%" stop-color="${aura}" stop-opacity="0.72" /><stop offset="48%" stop-color="${mid}" stop-opacity="0.28" /><stop offset="100%" stop-color="${deep}" stop-opacity="0" /></radialGradient><linearGradient id="nx-cb-${uid}" x1="48%" y1="18%" x2="52%" y2="82%"><stop offset="0%" stop-color="${hi}" /><stop offset="52%" stop-color="${mid}" /><stop offset="86%" stop-color="${sh}" /><stop offset="100%" stop-color="${deep}" /></linearGradient><radialGradient id="nx-cg-${uid}" cx="50%" cy="46%" r="52%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.96" /><stop offset="45%" stop-color="${hi}" stop-opacity="0.6" /><stop offset="100%" stop-color="${mid}" stop-opacity="0" /></radialGradient><radialGradient id="nx-cl-${uid}" cx="50%" cy="44%" r="54%"><stop offset="0%" stop-color="${hi}" stop-opacity="0.58" /><stop offset="100%" stop-color="${mid}" stop-opacity="0" /></radialGradient><linearGradient id="nx-cs-${uid}" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0" /><stop offset="48%" stop-color="#ffffff" stop-opacity="0.55" /><stop offset="100%" stop-color="#ffffff" stop-opacity="0" /></linearGradient><filter id="nx-cf-${uid}" x="-18%" y="-18%" width="136%" height="136%"><feTurbulence type="fractalNoise" baseFrequency="0.16" numOctaves="3" seed="7" result="n" /><feDisplacementMap in="SourceGraphic" in2="n" scale="3.4" xChannelSelector="R" yChannelSelector="G" result="d" /><feGaussianBlur in="d" stdDeviation="0.55" /></filter><clipPath id="nx-cc-${uid}"><path d="${d}" /></clipPath></defs>
    <ellipse class="nx-cloud-aura" cx="50" cy="52" rx="49" ry="39" fill="url(#nx-ca-${uid})" />
    <g class="nx-mascot-body" filter="url(#nx-cf-${uid})"><path d="${d}" fill="url(#nx-cb-${uid})" /><g clip-path="url(#nx-cc-${uid})"><ellipse class="nx-cloud-lobe-l" cx="31" cy="54" rx="22" ry="18" fill="url(#nx-cl-${uid})" /><ellipse class="nx-cloud-lobe-r" cx="69" cy="52" rx="21" ry="17" fill="url(#nx-cl-${uid})" /><ellipse class="nx-cloud-glow-core" cx="48" cy="40" rx="24" ry="18" fill="url(#nx-cg-${uid})" /><rect class="nx-cloud-sheen" x="-44" y="10" width="52" height="72" fill="url(#nx-cs-${uid})" transform="rotate(-18 50 50)" /></g></g>
    <g class="nx-cloud-motes"><circle class="nx-cloud-mote nx-cloud-mote-1" cx="16" cy="46" r="2.2" fill="${hi}" /><circle class="nx-cloud-mote nx-cloud-mote-2" cx="84" cy="42" r="2" fill="#ffffff" /><circle class="nx-cloud-mote nx-cloud-mote-3" cx="56" cy="22" r="1.9" fill="${hi}" /></g>
    <g class="nx-mascot-eyes"><rect x="40.2" y="45.2" width="5.2" height="14.2" rx="2.6" fill="#27323d" /><rect x="54.6" y="45.2" width="5.2" height="14.2" rx="2.6" fill="#27323d" /></g>
  </svg>`;
}

function renderStarMascot(color, size) {
  const uid = color.replace('#', '');
  const d = MASCOT_PATHS.star.d;
  const [[lx, ly], [rx, ry]] = MASCOT_PATHS.star.eyes;
  const hi = mixHex(color, '#ffffff', 0.24), sh = mixHex(color, '#090b10', 0.38), deep = mixHex(color, '#05070a', 0.62);
  const miniStar = (n) => `<g class="nx-star-mini nx-star-mini-${n}"><g transform="translate(50 50) scale(0.42) translate(-50 -50)"><path d="${d}" fill="url(#nx-star-body-${uid})" stroke="url(#nx-star-rim-${uid})" stroke-width="2" stroke-linejoin="round" /><ellipse cx="${lx}" cy="${ly}" rx="3.2" ry="8.2" fill="#111318" /><ellipse cx="${rx}" cy="${ry}" rx="3.2" ry="8.2" fill="#111318" /></g></g>`;
  return `<svg class="nx-mascot nx-mascot--star" style="--mascot-color:${color};--star-hi:${hi};overflow:visible!important" width="${size}" height="${size}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <radialGradient id="nx-star-ambient-${uid}" cx="50%" cy="51%" r="50%"><stop offset="0%" stop-color="${color}" stop-opacity="0.78" /><stop offset="46%" stop-color="${sh}" stop-opacity="0.38" /><stop offset="100%" stop-color="${deep}" stop-opacity="0" /></radialGradient>
      <radialGradient id="nx-star-body-${uid}" cx="50%" cy="44%" r="58%"><stop offset="0%" stop-color="${hi}" /><stop offset="52%" stop-color="${color}" /><stop offset="84%" stop-color="${color}" /><stop offset="100%" stop-color="${sh}" /></radialGradient>
      <linearGradient id="nx-star-rim-${uid}" x1="50%" y1="0%" x2="50%" y2="100%"><stop offset="0%" stop-color="${hi}" stop-opacity="0.88" /><stop offset="58%" stop-color="${color}" stop-opacity="0.72" /><stop offset="100%" stop-color="${sh}" stop-opacity="0.92" /></linearGradient>
      <radialGradient id="nx-star-flash-g-${uid}" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${hi}" stop-opacity="0.95" /><stop offset="48%" stop-color="${color}" stop-opacity="0.8" /><stop offset="100%" stop-color="${sh}" stop-opacity="0" /></radialGradient>
      <filter id="nx-star-bloom-${uid}" x="-55%" y="-55%" width="210%" height="210%"><feGaussianBlur in="SourceGraphic" stdDeviation="4.5" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
    </defs>
    <circle class="nx-star-halo" cx="50" cy="51" r="72" fill="url(#nx-star-ambient-${uid})" />
    <circle class="nx-star-flash" cx="50" cy="50" r="66" fill="url(#nx-star-flash-g-${uid})" />
    <g class="nx-star-burst-rays" stroke="${color}" stroke-width="3.2" stroke-linecap="round"><line x1="50" y1="50" x2="50" y2="2" /><line x1="50" y1="50" x2="96" y2="35" /><line x1="50" y1="50" x2="78" y2="90" /><line x1="50" y1="50" x2="22" y2="90" /><line x1="50" y1="50" x2="4" y2="35" /></g>
    <g class="nx-star-swirls" fill="none" stroke="${hi}" stroke-width="5.5" stroke-linecap="round"><path d="M50 50 Q38 22 54 -6" /><path d="M50 50 Q78 30 104 42" /><path d="M50 50 Q76 74 62 104" /><path d="M50 50 Q24 74 8 92" /><path d="M50 50 Q20 34 -4 34" /></g>
    <g class="nx-star-flare"><ellipse cx="50" cy="50" rx="82" ry="7" fill="${hi}" /><ellipse cx="50" cy="50" rx="7" ry="82" fill="${hi}" /></g>
    <circle class="nx-star-ring-a" cx="50" cy="50" r="46" fill="none" stroke="${hi}" stroke-width="4.5" />
    <circle class="nx-star-ring-b" cx="50" cy="50" r="38" fill="none" stroke="${color}" stroke-width="3.2" />
    ${miniStar(1)}${miniStar(2)}${miniStar(3)}${miniStar(4)}${miniStar(5)}
    <g class="nx-star-dust" fill="${hi}"><circle cx="14" cy="18" r="3.2" /><circle cx="88" cy="16" r="2.8" /><circle cx="92" cy="58" r="3.4" /><circle cx="76" cy="90" r="3" /><circle cx="22" cy="88" r="2.9" /><circle cx="6" cy="56" r="2.6" /><circle cx="34" cy="8" r="2.3" /><circle cx="68" cy="10" r="2.5" /></g>
    <g class="nx-star-main"><g class="nx-mascot-body" filter="url(#nx-star-bloom-${uid})"><path d="${d}" fill="url(#nx-star-body-${uid})" stroke="url(#nx-star-rim-${uid})" stroke-width="1.4" stroke-linejoin="round" /></g><g class="nx-mascot-eyes"><ellipse cx="${lx}" cy="${ly}" rx="3.1" ry="7.4" fill="#111318" /><ellipse cx="${rx}" cy="${ry}" rx="3.1" ry="7.4" fill="#111318" /><circle cx="${lx - 0.9}" cy="${ly - 2.4}" r="1.15" fill="#ffffff" opacity="0.92" /><circle cx="${rx - 0.9}" cy="${ry - 2.4}" r="1.15" fill="#ffffff" opacity="0.92" /></g></g>
  </svg>`;
}

window.renderNexusMascot = function renderNexusMascot(icon, avatarColor, size = 24) {
  const shapeKey = Object.prototype.hasOwnProperty.call(MASCOT_PATHS, icon) ? icon : 'cloud';
  const color = safeHex(avatarColor);
  if (shapeKey === 'cloud') return renderCloudMascot(color, size);
  if (shapeKey === 'star') return renderStarMascot(color, size);
  if (shapeKey === 'flame') return renderFlameMascot(color, size);
  if (shapeKey === 'ghost' && typeof window.renderGhostMascot === 'function') return window.renderGhostMascot(color, size);
  if (shapeKey === 'heart' && typeof window.renderHeartMascot === 'function') return window.renderHeartMascot(color, size);
  if (shapeKey === 'leaf') return renderLeafMascot(color, size);
  if (shapeKey === 'fuzzy-circle' && typeof window.renderOrbMascot === 'function') return window.renderOrbMascot(color, size);
  const shape = MASCOT_PATHS[shapeKey];
  const eyeColor = shape.fuzzy ? '#fff7e8' : '#111827';
  const rx = shape.fuzzy ? 4.2 : 3.4;
  const ry = shape.fuzzy ? 6.8 : 5.4;
  const fuzzyClass = shape.fuzzy ? ' nx-mascot--fuzzy' : '';
  return `<svg class="nx-mascot nx-mascot--${shapeKey}${fuzzyClass}" style="--mascot-color:${color}" width="${size}" height="${size}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <g class="nx-mascot-body">
      <path d="${shape.d}" fill="${color}" stroke="rgba(255,255,255,0.22)" stroke-width="2" />
    </g>
    ${elementalExtras(shapeKey, color, shape.fuzzy)}
    <g class="nx-mascot-eyes">
      <ellipse cx="${shape.eyes[0][0]}" cy="${shape.eyes[0][1]}" rx="${rx}" ry="${ry}" fill="${eyeColor}" />
      <ellipse cx="${shape.eyes[1][0]}" cy="${shape.eyes[1][1]}" rx="${rx}" ry="${ry}" fill="${eyeColor}" />
      ${shape.fuzzy ? '' : `<circle cx="${shape.eyes[0][0] - 1.1}" cy="${shape.eyes[0][1] - 1.8}" r="1.2" fill="#ffffff" opacity="0.92" /><circle cx="${shape.eyes[1][0] - 1.1}" cy="${shape.eyes[1][1] - 1.8}" r="1.2" fill="#ffffff" opacity="0.92" />`}
    </g>
  </svg>`;
};
