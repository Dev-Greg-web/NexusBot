export interface DockProfileSettings {
  scale: number;
  mascotScale: number;
  opacity: number;
  glowIntensity: number;
  showClock: boolean;
  alwaysOnTop: boolean;
  autoHide: boolean;
  animationsEnabled: boolean;
}

export const DEFAULT_IDLE_PROFILE: DockProfileSettings = {
  scale: 1.0, mascotScale: 1.0, opacity: 0.94, glowIntensity: 1.0, showClock: true, alwaysOnTop: true, autoHide: false, animationsEnabled: true,
};

export const DEFAULT_WORKING_PROFILE: DockProfileSettings = {
  scale: 1.0, mascotScale: 1.0, opacity: 0.94, glowIntensity: 1.0, showClock: false, alwaysOnTop: true, autoHide: false, animationsEnabled: true,
};

interface DockProfileEditorProps {
  mode: 'idle' | 'working';
  profile: DockProfileSettings;
  onChange: (patch: Partial<DockProfileSettings>, immediate?: boolean) => void;
}

export function DockProfileEditor({ mode, profile, onChange }: DockProfileEditorProps) {
  const slider = (key: 'scale' | 'mascotScale' | 'opacity' | 'glowIntensity', label: string, min: number, max: number, step: number) => (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[12.5px]">
        <span className="font-medium text-[var(--nx-text-secondary)]">{label}</span>
        <span className="font-mono text-[11.5px] text-[var(--nx-text-muted)]">{Math.round(profile[key] * 100)}%</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={profile[key]}
        onChange={(e) => onChange({ [key]: Number(e.target.value) })}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-[var(--nx-surface-hover)] accent-emerald-500"
      />
    </div>
  );

  const toggle = (key: 'showClock' | 'alwaysOnTop' | 'autoHide' | 'animationsEnabled', label: string, desc: string) => (
    <button
      type="button"
      onClick={() => onChange({ [key]: !profile[key] }, true)}
      aria-pressed={profile[key]}
      className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] px-3.5 py-2.5 text-left transition-colors hover:border-[var(--nx-border-strong)] cursor-pointer"
    >
      <div>
        <div className="text-[12.5px] font-medium text-[var(--nx-text)]">{label}</div>
        <div className="text-[11px] text-[var(--nx-text-muted)]">{desc}</div>
      </div>
      <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${profile[key] ? 'bg-emerald-500' : 'bg-zinc-600/60'}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${profile[key] ? 'translate-x-4' : 'translate-x-0.5'}`} />
      </span>
    </button>
  );

  return (
    <div className="space-y-3">
      <div className="grid gap-3 rounded-2xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-4 sm:grid-cols-2">
        {slider('scale', 'Dock Scale', 0.8, 2.0, 0.05)}
        {slider('mascotScale', 'Mascot Scale', 0.8, 1.8, 0.05)}
        {slider('opacity', 'Background Opacity', 0.6, 1.0, 0.02)}
        {slider('glowIntensity', 'Glow Intensity', 0.5, 1.8, 0.05)}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {toggle(
          'showClock',
          mode === 'idle' ? 'Show clock in IDLE' : 'Show clock in WORKING',
          mode === 'idle' ? 'Display HH:MM clock between status dot and Terminal.' : 'Show compact clock alongside active agent status.',
        )}
        {toggle('alwaysOnTop', 'Always on top', `Keep the dock above other windows in ${mode.toUpperCase()} state.`)}
        {toggle('autoHide', 'Auto-hide dock', `Allow dock to auto-hide when in ${mode.toUpperCase()} state.`)}
        {toggle('animationsEnabled', 'Enable animations', `Enable mascot and glow transitions in ${mode.toUpperCase()} state.`)}
      </div>
    </div>
  );
}
