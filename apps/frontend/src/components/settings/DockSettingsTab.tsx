import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, RotateCcw, Terminal } from 'lucide-react';
import type { BotIconId } from '../../types/bot';
import { apiFetch } from '../../utils/apiClient';
import { BotAvatar } from '../BotAvatar';
import {
  DockProfileEditor,
  type DockProfileSettings,
} from './DockProfileEditor';

import {
  DEFAULT_DOCK,
  mergeDockPatches as mergePatches,
  normalizeDock,
  type DockSettings,
  type DockSettingsPatch,
} from '../../utils/dockSettingsHelpers';
export type { DockSettings };

const PREVIEW_MASCOTS: { id: BotIconId; label: string; color: string }[] = [
  { id: 'flame', label: 'Flame', color: '#f97316' },
  { id: 'leaf', label: 'Leaf', color: '#10b981' },
  { id: 'lightning', label: 'Lightning', color: '#38bdf8' },
  { id: 'star', label: 'Star', color: '#a855f7' },
];

export function DockSettingsTab() {
  const [cfg, setCfg] = useState<DockSettings>(DEFAULT_DOCK);
  const [loading, setLoading] = useState(true);
  const [activeProfile, setActiveProfile] = useState<'idle' | 'working'>('idle');
  const [previewMascot, setPreviewMascot] = useState<BotIconId>('flame');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  const lastConfirmedRef = useRef<DockSettings>(DEFAULT_DOCK);
  const pendingPatchRef = useRef<DockSettingsPatch>({});
  const inflightRef = useRef(false);
  const debounceRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const resetVersionRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, []);

  useEffect(() => {
    let active = true;
    void apiFetch('/api/dock/settings')
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as { settings?: Partial<DockSettings> };
      })
      .then((data) => {
        if (!active) return;
        const norm = normalizeDock(data?.settings);
        lastConfirmedRef.current = norm;
        setCfg(norm);
      })
      .catch((err) => {
        if (!active) return;
        setSaveState('error');
        setSaveError(err instanceof Error ? `Failed to load Dock settings: ${err.message}` : 'Failed to load Dock settings.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const flushQueue = useCallback(async () => {
    if (inflightRef.current) return;
    const patch = pendingPatchRef.current;
    if (Object.keys(patch).length === 0) return;
    pendingPatchRef.current = {};
    inflightRef.current = true;
    const reqResetVer = resetVersionRef.current;
    if (mountedRef.current) { setSaveState('saving'); setSaveError(null); }
    try {
      const res = await apiFetch('/api/dock/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { settings?: Partial<DockSettings> };
      if (!mountedRef.current || reqResetVer !== resetVersionRef.current) return;
      const confirmed = normalizeDock(data?.settings);
      lastConfirmedRef.current = confirmed;
      if (Object.keys(pendingPatchRef.current).length === 0) {
        setCfg(confirmed);
        setSaveState('saved');
      }
    } catch (err) {
      if (!mountedRef.current || reqResetVer !== resetVersionRef.current) return;
      if (Object.keys(pendingPatchRef.current).length === 0) setCfg(lastConfirmedRef.current);
      setSaveState('error');
      setSaveError(err instanceof Error ? `Save failed: ${err.message}` : 'Failed to persist Dock settings.');
    } finally {
      inflightRef.current = false;
      if (mountedRef.current && Object.keys(pendingPatchRef.current).length > 0) void flushQueue();
    }
  }, []);

  const queuePatch = (patch: DockSettingsPatch, immediate = false) => {
    setCfg((prev) => normalizeDock(mergePatches(prev, patch) as DockSettings));
    pendingPatchRef.current = mergePatches(pendingPatchRef.current, patch);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    if (immediate) void flushQueue();
    else debounceRef.current = window.setTimeout(() => void flushQueue(), 60);
  };

  const handleProfilePatch = (mode: 'idle' | 'working', patch: Partial<DockProfileSettings>, immediate = false) => {
    if (mode === 'idle') queuePatch({ idleProfile: patch }, immediate);
    else queuePatch({ workingProfile: patch }, immediate);
  };

  const handleReset = async () => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    pendingPatchRef.current = {};
    resetVersionRef.current += 1;
    const reqResetVer = resetVersionRef.current;
    setSaveState('saving');
    setSaveError(null);
    try {
      const res = await apiFetch('/api/dock/settings/reset', { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { settings?: Partial<DockSettings> };
      if (!mountedRef.current || reqResetVer !== resetVersionRef.current) return;
      const confirmed = normalizeDock(data?.settings);
      lastConfirmedRef.current = confirmed;
      setCfg(confirmed);
      setSaveState('saved');
    } catch (err) {
      if (!mountedRef.current) return;
      setSaveState('error');
      setSaveError(err instanceof Error ? `Reset failed: ${err.message}` : 'Failed to reset Dock settings.');
    }
  };

  const previewProfile = activeProfile === 'idle' ? cfg.idleProfile : cfg.workingProfile;
  const activeM = PREVIEW_MASCOTS.find((m) => m.id === previewMascot) ?? PREVIEW_MASCOTS[0];
  const mascotPx = Math.round(22 * previewProfile.scale * previewProfile.mascotScale);

  const overlaySlider = (key: 'overlayOpacity', label: string, min: number, max: number, step: number) => (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[12.5px]">
        <span className="font-medium text-[var(--nx-text-secondary)]">{label}</span>
        <span className="font-mono text-[11.5px] text-[var(--nx-text-muted)]">{Math.round(cfg[key] * 100)}%</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={cfg[key]} onChange={(e) => queuePatch({ [key]: Number(e.target.value) })} className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-[var(--nx-surface-hover)] accent-emerald-500" />
    </div>
  );

  const overlayToggle = (key: 'overlayEnabled' | 'overlayStatusPanelEnabled', label: string, desc: string) => (
    <button type="button" onClick={() => queuePatch({ [key]: !cfg[key] }, true)} className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] px-3.5 py-2.5 text-left hover:border-[var(--nx-border-strong)] cursor-pointer">
      <div><div className="text-[12.5px] font-medium text-[var(--nx-text)]">{label}</div><div className="text-[11px] text-[var(--nx-text-muted)]">{desc}</div></div>
      <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${cfg[key] ? 'bg-emerald-500' : 'bg-zinc-600/60'}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${cfg[key] ? 'translate-x-4' : 'translate-x-0.5'}`} />
      </span>
    </button>
  );

  if (loading) {
    return <div className="flex items-center justify-center py-12 text-[var(--nx-text-muted)]"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[13.5px] font-semibold text-[var(--nx-text)]">Dock Settings</h3>
          <p className="text-[11.5px] text-[var(--nx-text-muted)]">Separate persistent profiles for IDLE and WORKING states — editable anytime.</p>
        </div>
        <div className="flex items-center gap-2">
          {saveState === 'saving' && <span className="inline-flex items-center gap-1 text-[11px] text-[var(--nx-text-muted)]"><Loader2 className="h-3 w-3 animate-spin" />Saving...</span>}
          {saveState === 'saved' && <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400"><CheckCircle2 className="h-3 w-3" />Saved</span>}
          <button type="button" onClick={handleReset} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[12px] font-medium text-[var(--nx-text-secondary)] hover:border-[var(--nx-border-strong)] cursor-pointer">
            <RotateCcw className="h-3.5 w-3.5" />Reset defaults
          </button>
        </div>
      </div>

      {saveError && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{saveError}</span>
        </div>
      )}

      {/* Independent IDLE / WORKING profile selector */}
      <div role="tablist" aria-label="Dock profile" className="grid grid-cols-2 gap-1.5 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-1">
        {([
          ['idle', 'IDLE SETTINGS'],
          ['working', 'WORKING SETTINGS'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={activeProfile === id}
            onClick={() => setActiveProfile(id)}
            className={`h-8 rounded-lg text-[11.5px] font-semibold tracking-wide transition-colors cursor-pointer ${
              activeProfile === id ? 'bg-emerald-500/20 text-emerald-300' : 'text-[var(--nx-text-muted)] hover:text-[var(--nx-text)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Live Preview Panel */}
      <div className="rounded-2xl border border-[var(--nx-border)] bg-[#090b0f] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Live Preview · {activeProfile.toUpperCase()}</span>
          <div className="flex items-center gap-1">
            {PREVIEW_MASCOTS.map((m) => (
              <button key={m.id} type="button" onClick={() => setPreviewMascot(m.id)} className={`rounded-md px-2 py-0.5 text-[11px] cursor-pointer ${previewMascot === m.id ? 'bg-white/12 text-white' : 'text-zinc-400 hover:text-zinc-200'}`}>{m.label}</button>
            ))}
          </div>
        </div>
        <div className="flex min-h-[84px] items-center justify-center py-2">
          <div className="inline-flex items-center justify-between rounded-full border border-white/10" style={{ height: `${Math.round(36 * previewProfile.scale)}px`, minWidth: `${Math.round((activeProfile === 'idle' ? (previewProfile.showClock ? 212 : 92) : 176) * previewProfile.scale)}px`, padding: `0 ${Math.round(12 * previewProfile.scale)}px`, gap: `${Math.round(10 * previewProfile.scale)}px`, background: `rgba(5, 6, 8, ${previewProfile.opacity})` }}>
            {activeProfile === 'idle' ? (
              <>
                <span className="rounded-full bg-emerald-400" style={{ width: `${Math.round(7 * previewProfile.scale)}px`, height: `${Math.round(7 * previewProfile.scale)}px`, boxShadow: `0 0 ${Math.round(8 * previewProfile.glowIntensity)}px rgba(52,211,153,0.5)` }} />
                {previewProfile.showClock && <span className="font-semibold tabular-nums text-white/95" style={{ fontSize: `${Math.round(12 * previewProfile.scale)}px` }}>14:52</span>}
                <Terminal className="text-zinc-300/80" style={{ width: `${Math.round(15 * previewProfile.scale)}px`, height: `${Math.round(15 * previewProfile.scale)}px` }} />
              </>
            ) : (
              <>
                <div className="inline-flex items-center" style={{ gap: `${Math.round(7 * previewProfile.scale)}px` }}>
                  <div style={{ width: `${mascotPx}px`, height: `${mascotPx}px`, filter: `drop-shadow(0 0 ${Math.round(6 * previewProfile.glowIntensity)}px ${activeM.color})` }}>
                    <BotAvatar icon={activeM.id} color="custom" avatarColor={activeM.color} className="!h-full !w-full" />
                  </div>
                  <span className="font-medium text-white" style={{ fontSize: `${Math.round(12 * previewProfile.scale)}px` }}>{activeM.label}</span>
                </div>
                {previewProfile.showClock && <span className="font-mono text-[10px] text-zinc-300">14:52</span>}
                <span className="rounded-full bg-emerald-500/15 font-semibold text-emerald-400" style={{ fontSize: `${Math.round(10.5 * previewProfile.scale)}px`, padding: `${Math.round(2 * previewProfile.scale)}px ${Math.round(7 * previewProfile.scale)}px` }}>Pracuje</span>
              </>
            )}
          </div>
        </div>
      </div>

      <DockProfileEditor mode={activeProfile} profile={previewProfile} onChange={(patch, imm) => handleProfilePatch(activeProfile, patch, imm)} />

      {/* Shared Computer Use Visual Overlay */}
      <div className="space-y-3 rounded-2xl border border-sky-500/25 bg-[var(--nx-surface)] p-4">
        <div>
          <h4 className="text-[13px] font-semibold text-[var(--nx-text)]">Computer Use Control Panel</h4>
          <p className="text-[11.5px] text-[var(--nx-text-muted)]">Kompaktowy panel pokazuje prośby o zgodę, status AI i odzyskanie kontroli. Nie rysuje kursora ani ruchów AI.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {overlayToggle('overlayEnabled', 'Enable desktop control panel', 'Show the Computer Use permission request and status panel.')}
          {overlayToggle('overlayStatusPanelEnabled', 'Show status panel', 'Show current Computer Use state and reclaim control.')}
        </div>
        <div className="grid gap-3 pt-1 sm:grid-cols-2">
          {overlaySlider('overlayOpacity', 'Overlay opacity', 0.2, 1.0, 0.02)}
        </div>
      </div>
    </div>
  );
}
