export const CANONICAL_CARD_ICONS = new Set<string>([
  'target',
  'chart',
  'shield',
  'bolt',
  'layers',
  'check',
  'globe',
  'users',
  'clock',
  'star',
  'code',
  'trend',
]);

const ICON_ALIAS_MAP: Record<string, string> = {
  // shield
  lock: 'shield',
  locked: 'shield',
  security: 'shield',
  secure: 'shield',
  privacy: 'shield',
  protect: 'shield',
  protection: 'shield',
  safety: 'shield',
  safe: 'shield',
  guard: 'shield',
  // bolt
  rocket: 'bolt',
  lightning: 'bolt',
  zap: 'bolt',
  speed: 'bolt',
  fast: 'bolt',
  flash: 'bolt',
  energy: 'bolt',
  power: 'bolt',
  // chart
  analytics: 'chart',
  graph: 'chart',
  bar: 'chart',
  barchart: 'chart',
  pie: 'chart',
  metrics: 'chart',
  stats: 'chart',
  data: 'chart',
  // users
  team: 'users',
  people: 'users',
  group: 'users',
  person: 'users',
  user: 'users',
  audience: 'users',
  community: 'users',
  // globe
  world: 'globe',
  web: 'globe',
  internet: 'globe',
  cloud: 'globe',
  network: 'globe',
  global: 'globe',
  link: 'globe',
  // clock
  time: 'clock',
  timer: 'clock',
  calendar: 'clock',
  schedule: 'clock',
  history: 'clock',
  deadline: 'clock',
  // code
  terminal: 'code',
  dev: 'code',
  cpu: 'code',
  api: 'code',
  gear: 'code',
  settings: 'code',
  wrench: 'code',
  chip: 'code',
  bot: 'code',
  brain: 'code',
  // trend
  growth: 'trend',
  arrow: 'trend',
  up: 'trend',
  trending: 'trend',
  rise: 'trend',
  // layers
  stack: 'layers',
  grid: 'layers',
  blocks: 'layers',
  boxes: 'layers',
  database: 'layers',
  architecture: 'layers',
  // target
  goal: 'target',
  focus: 'target',
  bullseye: 'target',
  aim: 'target',
  compass: 'target',
  // check
  ok: 'check',
  done: 'check',
  verify: 'check',
  verified: 'check',
  tick: 'check',
  checkmark: 'check',
  // star
  award: 'star',
  spark: 'star',
  sparkles: 'star',
  highlight: 'star',
  trophy: 'star',
  magic: 'star',
};

export function normalizeCardIcon(rawIcon: string): {
  icon: string;
  mappedFrom?: string;
  valid: boolean;
} {
  const trimmed = rawIcon.trim();
  const normalized = trimmed.toLowerCase().replace(/[\s_-]+/g, '');
  if (CANONICAL_CARD_ICONS.has(normalized)) {
    return { icon: normalized, valid: true };
  }
  const mapped = ICON_ALIAS_MAP[normalized];
  if (mapped) {
    return { icon: mapped, mappedFrom: trimmed, valid: true };
  }
  // Do NOT silently coerce or drop unknown/ambiguous icon names;
  // let strict schema validation reject them with the allowed enum list.
  return { icon: trimmed, valid: false };
}
