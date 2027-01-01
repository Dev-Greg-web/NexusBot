export type VideoStylePresetId =
  | 'auto'
  | 'custom'
  | 'apple_keynote'
  | 'aave_fintech'
  | 'duolingo_playful'
  | 'linear_dark_saas'
  | 'cyber_neon_3d'
  | 'vox_explainer'
  | 'nelvo_warm_glow'
  | 'strivio_fitness'
  | 'swiss_brutalist'
  | 'google_maps_flyover'
  | 'retro_terminal'
  | 'luxury_gold_noir'
  | 'pastel_bento'
  | 'kinetic_bw'
  | 'aurora_mesh';

export interface VideoStylePreset {
  id: VideoStylePresetId;
  name: string;
  tagline: string;
  swatches: [string, string, string];
  previewVariant: string;
  previewVideoUrl?: string;
  promptDirectives: string;
  isSpecial?: boolean;
}

export const VIDEO_STYLE_PRESETS: VideoStylePreset[] = [
  {
    id: 'auto',
    name: 'Auto (AI)',
    tagline: 'AI dobiera najlepszy styl pod temat i odbiorców.',
    swatches: ['#38BDF8', '#A78BFA', '#0B0E17'],
    previewVariant: 'auto',
    isSpecial: true,
    promptDirectives: 'Automatically pick the strongest visual art direction, contrast, and motion language tailored to the topic and audience.',
  },
  {
    id: 'custom',
    name: 'Własny styl',
    tagline: 'Opisz własny kierunek wizualny lub dodaj referencję.',
    swatches: ['#F472B6', '#38BDF8', '#18181B'],
    previewVariant: 'custom',
    isSpecial: true,
    promptDirectives: 'Follow the user custom style description and attached reference file closely while preserving sharp mobile readability and smooth motion.',
  },
  {
    id: 'apple_keynote',
    name: 'Apple Keynote',
    tagline: 'Minimalizm, czysta biel/czerń, szklane pigułki, fizyka spring.',
    swatches: ['#FFFFFF', '#0A0A0C', '#3B82F6'],
    previewVariant: 'apple_keynote',
    previewVideoUrl: '/style-previews/apple_keynote.webm',
    promptDirectives: 'Palette: pure white/obsidian contrast with subtle blue glow. Typography: clean SF Pro geometric sans, generous whitespace. Elements: frosted glass pills, floating rounded UI cards. Motion: silky spring physics, gentle depth blur, soft studio lighting.',
  },
  {
    id: 'aave_fintech',
    name: 'Aave Fintech',
    tagline: 'Jasna biel #FFFFFF, żywy fiolet/kobalt, liczniki i wykresy.',
    swatches: ['#FFFFFF', '#7C3AED', '#2563EB'],
    previewVariant: 'aave_fintech',
    previewVideoUrl: '/style-previews/aave_fintech.webm',
    promptDirectives: 'Palette: crisp #FFFFFF canvas, vibrant violet (#7C3AED) and cobalt (#2563EB) accents. Typography: tabular numerals, crisp neo-grotesk headings. Elements: rolling number counters, clean rising bar charts, sharp fintech cards. Motion: snappy data reveals and smooth ease-out slides.',
  },
  {
    id: 'duolingo_playful',
    name: 'Duolingo Pop',
    tagline: 'Mocne przeskoki biel ↔ żywy kolor, sprężyste 3D, energia.',
    swatches: ['#58CC02', '#1CB0F6', '#FFFFFF'],
    previewVariant: 'duolingo_playful',
    previewVideoUrl: '/style-previews/duolingo_playful.webm',
    promptDirectives: 'Palette: bold alternating flips between pure white and vibrant lime (#58CC02) / sky blue (#1CB0F6) / sunny amber. Typography: thick rounded display font. Elements: bouncy 3D badges, bubbly speech cards, playful stickers. Motion: elastic overshoot springs, energetic pop cuts.',
  },
  {
    id: 'linear_dark_saas',
    name: 'Linear Dark SaaS',
    tagline: 'Głęboki obsydian, ramki 1px, chłodny metaliczny blask.',
    swatches: ['#0B0C10', '#5E6AD2', '#E2E8F0'],
    previewVariant: 'linear_dark_saas',
    previewVideoUrl: '/style-previews/linear_dark_saas.webm',
    promptDirectives: 'Palette: deep obsidian (#0B0C10), subtle hairline 1px borders, indigo (#5E6AD2) and silver rim light. Typography: tight Inter/sans tracking. Elements: precision UI command palettes, timeline rows, subtle sheen sweep. Motion: controlled mechanical easing, micro-zoom camera moves.',
  },
  {
    id: 'cyber_neon_3d',
    name: 'Cyber Neon 3D',
    tagline: 'Ciemny kosmos, cyjan/fiolet/szmaragd, siatki 3D i glow.',
    swatches: ['#050814', '#00F5D4', '#A855F7'],
    previewVariant: 'cyber_neon_3d',
    previewVideoUrl: '/style-previews/cyber_neon_3d.webm',
    promptDirectives: 'Palette: deep space navy (#050814), electric cyan (#00F5D4), violet (#A855F7), emerald accents. Elements: 3D wireframe grids, floating prisms, neon rim lighting, volumetric bloom. Camera: dynamic orbit and dolly-through transitions with zoom-blur cuts.',
  },
  {
    id: 'vox_explainer',
    name: 'Vox Editorial',
    tagline: 'Kremowy papier, mocne szeryfy, podkreślenia markerem.',
    swatches: ['#F5F0E1', '#FACC15', '#1C1917'],
    previewVariant: 'vox_explainer',
    previewVideoUrl: '/style-previews/vox_explainer.webm',
    promptDirectives: 'Palette: warm newsprint cream (#F5F0E1), charcoal ink (#1C1917), highlighter yellow (#FACC15). Typography: editorial serif headlines paired with clean sans labels. Elements: animated marker underlines, paper texture cutouts, crisp infographic arrows. Motion: documentary snap-zooms and layered reveals.',
  },
  {
    id: 'nelvo_warm_glow',
    name: 'Warm Amber Studio',
    tagline: 'Ciemna czerń + ciepły bursztynowy blask, kursor i typing.',
    swatches: ['#0F0C0A', '#F59E0B', '#FDE68A'],
    previewVariant: 'nelvo_warm_glow',
    previewVideoUrl: '/style-previews/nelvo_warm_glow.webm',
    promptDirectives: 'Palette: dark espresso-black (#0F0C0A), warm amber radial glow (#F59E0B), soft cream highlights. Typography: refined modern sans. Elements: live typing prompt box, gliding mouse cursor with click ripples, warm studio vignette. Motion: cozy focused rack-focus and smooth UI typing beats.',
  },
  {
    id: 'strivio_fitness',
    name: 'Strivio Dark Pulse',
    tagline: 'Czerń + neonowa czerwień/koral, makro na liczniki i paski.',
    swatches: ['#0A0A0A', '#FF3B5C', '#FB7185'],
    previewVariant: 'strivio_fitness',
    previewVideoUrl: '/style-previews/strivio_fitness.webm',
    promptDirectives: 'Palette: jet black (#0A0A0A), pulsing coral-red (#FF3B5C), high-contrast white metrics. Typography: condensed bold athletic numerals. Elements: macro close-ups on progress rings, heartbeat pulses, intensity bars. Motion: rhythmic beat-synced slams and whip pans.',
  },
  {
    id: 'swiss_brutalist',
    name: 'Swiss Typo',
    tagline: 'Czysta siatka, wielka typografia B&W, ostry czerwony akcent.',
    swatches: ['#F8FAFC', '#09090B', '#EF4444'],
    previewVariant: 'swiss_brutalist',
    previewVideoUrl: '/style-previews/swiss_brutalist.webm',
    promptDirectives: 'Palette: stark off-white (#F8FAFC), pure black (#09090B), single signal red (#EF4444) accent. Typography: massive International Typographic Style grid headings. Elements: visible hairline grid rules, geometric blocks. Motion: hard razor-sharp cuts and crisp slide alignments.',
  },
  {
    id: 'google_maps_flyover',
    name: '3D Map Cinematic',
    tagline: 'Przelot 3D nad miastem/globusem, neonowe trasy i pinezki.',
    swatches: ['#07121F', '#38BDF8', '#22D3EE'],
    previewVariant: 'google_maps_flyover',
    previewVideoUrl: '/style-previews/google_maps_flyover.webm',
    promptDirectives: 'Palette: dark night-map slate (#07121F), glowing cyan/blue route splines (#38BDF8), crisp white location pins. Camera: sweeping 3D tilted map flyovers, pitching dive reveals, orbital lock on landmarks. Elements: floating frosted place cards and animated route draw-on.',
  },
  {
    id: 'retro_terminal',
    name: 'Hacker Terminal',
    tagline: 'Monospace/CLI, zielony/bursztynowy kod, typing i glitch.',
    swatches: ['#050B07', '#22C55E', '#F59E0B'],
    previewVariant: 'retro_terminal',
    previewVideoUrl: '/style-previews/retro_terminal.webm',
    promptDirectives: 'Palette: phosphor dark (#050B07), terminal green (#22C55E) with amber (#F59E0B) warnings. Typography: crisp monospace CLI font. Elements: rapid command typing, blinking block cursor, scanlines, subtle RGB glitch transitions. Motion: instant terminal snaps and log cascade scrolling.',
  },
  {
    id: 'luxury_gold_noir',
    name: 'Obsidian Gold',
    tagline: 'Głęboka czerń + szczotkowane złoto/szmaragd, kinowe najazdy.',
    swatches: ['#09090B', '#D4AF37', '#10B981'],
    previewVariant: 'luxury_gold_noir',
    previewVideoUrl: '/style-previews/luxury_gold_noir.webm',
    promptDirectives: 'Palette: matte obsidian black (#09090B), brushed champagne gold (#D4AF37), subtle emerald (#10B981) highlight. Typography: refined high-contrast serif/luxury sans with wide tracking. Lighting: slow metallic specular sweeps. Camera: graceful cinema dolly-ins and cross dissolves.',
  },
  {
    id: 'pastel_bento',
    name: 'Pastel Bento',
    tagline: 'Jasne modułowe kafelki bento-grid, miękkie cienie.',
    swatches: ['#F8F7FF', '#C4B5FD', '#99F6E4'],
    previewVariant: 'pastel_bento',
    previewVideoUrl: '/style-previews/pastel_bento.webm',
    promptDirectives: 'Palette: airy off-white (#F8F7FF), lavender (#C4B5FD), mint (#99F6E4), soft peach. Elements: rounded modular bento-grid cards, gentle elevation shadows, crisp clean icons. Motion: staggered card lifts and friendly bouncy micro-interactions.',
  },
  {
    id: 'kinetic_bw',
    name: 'High-Contrast B&W',
    tagline: 'Wyłącznie czysta biel i głęboka czerń, agresywne napisy.',
    swatches: ['#FFFFFF', '#000000', '#71717A'],
    previewVariant: 'kinetic_bw',
    previewVideoUrl: '/style-previews/kinetic_bw.webm',
    promptDirectives: 'Palette: strictly pure black (#000000) and pure white (#FFFFFF) with rapid polarity inversions. Typography: colossal brutal kinetic type filling the frame. Motion: flash cuts, scale punches, strobe emphasis on key words synced to percussion.',
  },
  {
    id: 'aurora_mesh',
    name: 'Aurora Mesh',
    tagline: 'Płynne wielokolorowe gradienty aurora i glassmorphism.',
    swatches: ['#0B1020', '#60A5FA', '#E879F9'],
    previewVariant: 'aurora_mesh',
    previewVideoUrl: '/style-previews/aurora_mesh.webm',
    promptDirectives: 'Palette: deep twilight (#0B1020) illuminated by flowing blue (#60A5FA), magenta (#E879F9), and teal aurora mesh waves. Elements: translucent glassmorphism cards with luminous edges. Motion: liquid gradient drift, dreamy parallax, silky dissolves.',
  },
];

export const VIDEO_STYLE_PRESET_LIST: VideoStylePreset[] = VIDEO_STYLE_PRESETS.filter((p) => !p.isSpecial);

export function getVideoStylePreset(id?: string): VideoStylePreset {
  if (!id) return VIDEO_STYLE_PRESETS[0];
  return VIDEO_STYLE_PRESETS.find((p) => p.id === id) ?? VIDEO_STYLE_PRESETS[0];
}
