import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { BOT_CATEGORIES, BOT_ICONS, MASCOT_COLOR_PRESETS } from '../constants/bots';
import { cloneBotAiConfig, createDefaultBotAiConfig } from '../types/ai';
import type { Bot, BotColorId, BotFormData } from '../types/bot';
import { isValidHex, normalizeHex, resolveBotColor } from '../utils/mascotColor';
import { BotAiConfigSection } from './ai/BotAiConfigSection';
import { BotLivePreview } from './BotLivePreview';
import { MascotPicker } from './mascots/MascotPicker';

export type BotModalMode = 'create' | 'edit' | 'icon' | 'ai';

interface BotModalProps {
  isOpen: boolean;
  mode: BotModalMode;
  initialBot?: Bot | null;
  onClose: () => void;
  onSubmit: (data: BotFormData) => void;
}

const makeDefaultForm = (): BotFormData => ({
  name: '',
  description: '',
  category: 'General',
  icon: 'cloud',
  color: 'cloud-white',
  avatarColor: '#E8ECF2',
  customColor: undefined,
  instructions: '',
  aiConfig: createDefaultBotAiConfig(),
  role: 'specialist',
  proactive: true,
  status: 'Ready',
});

export function BotModal({ isOpen, mode, initialBot, onClose, onSubmit }: BotModalProps) {
  const [form, setForm] = useState<BotFormData>(makeDefaultForm);
  const [tab, setTab] = useState<'profile' | 'ai'>('profile');
  const [hexInput, setHexInput] = useState('#E8ECF2');
  const [error, setError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setTab(mode === 'ai' ? 'ai' : 'profile');
    if (initialBot && mode !== 'create') {
      const resolved = resolveBotColor(initialBot.color, initialBot.customColor, initialBot.avatarColor);
      setForm({
        name: initialBot.name,
        description: initialBot.description,
        category: initialBot.category,
        icon: initialBot.icon,
        color: initialBot.color,
        avatarColor: resolved.hex,
        customColor: initialBot.customColor,
        instructions: initialBot.instructions,
        aiConfig: cloneBotAiConfig(initialBot.aiConfig),
        role: initialBot.role ?? (initialBot.name.toLowerCase().includes('nexus core') ? 'orchestrator' : 'specialist'),
        proactive: initialBot.proactive !== false,
        status: initialBot.status,
      });
      setHexInput(resolved.hex);
    } else {
      setForm(makeDefaultForm());
      setHexInput('#E8ECF2');
    }
    const timer = window.setTimeout(() => {
      if (mode === 'create' || mode === 'edit') nameInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [isOpen, mode, initialBot]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const resolvedColor = resolveBotColor(form.color, form.customColor, form.avatarColor);
  const currentIconDef = BOT_ICONS.find((i) => i.id === form.icon) ?? BOT_ICONS[0];
  const previewName = form.name.trim() || 'Untitled Bot';
  const previewDesc = form.description.trim() || 'A short description of what this bot will help you with.';

  const handleSelectPreset = (presetId: BotColorId, hex: string) => {
    const normalized = normalizeHex(hex);
    setForm((f) => ({ ...f, color: presetId, avatarColor: normalized, customColor: undefined }));
    setHexInput(normalized);
  };

  const handleCustomColorPick = (hex: string) => {
    const normalized = normalizeHex(hex);
    setForm((f) => ({ ...f, color: 'custom', avatarColor: normalized, customColor: normalized }));
    setHexInput(normalized);
  };

  const handleHexInputChange = (value: string) => {
    const formatted = value.startsWith('#') ? value : `#${value}`;
    setHexInput(formatted.slice(0, 7).toUpperCase());
    if (isValidHex(formatted)) {
      const normalized = normalizeHex(formatted);
      setForm((f) => ({ ...f, color: 'custom', avatarColor: normalized, customColor: normalized }));
    }
  };

  const handleRestoreOriginal = () => {
    const defaultPreset =
      MASCOT_COLOR_PRESETS.find((p) => p.id === currentIconDef.defaultColor) ?? MASCOT_COLOR_PRESETS[0];
    setForm((f) => ({ ...f, color: currentIconDef.defaultColor, avatarColor: defaultPreset.hex, customColor: undefined }));
    setHexInput(defaultPreset.hex);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      setTab('profile');
      setError('Please enter a name for your bot.');
      return;
    }
    const finalHex = normalizeHex(form.avatarColor || hexInput);
    onSubmit({
      ...form,
      name: trimmedName,
      description: form.description.trim(),
      instructions: form.instructions.trim(),
      avatarColor: finalHex,
      customColor: form.color === 'custom' ? finalHex : undefined,
      aiConfig: cloneBotAiConfig(form.aiConfig),
    });
  };

  const title = mode === 'create' ? 'Create Bot' : mode === 'icon' ? 'Customize Mascot' : mode === 'ai' ? 'AI Configuration' : 'Edit Bot';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5" role="dialog" aria-modal="true" aria-labelledby="bot-modal-title">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-[3px]" onClick={onClose} aria-hidden="true" />
      <form onSubmit={handleSubmit} className="relative z-10 flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--nx-border-strong)] bg-[var(--nx-panel)] shadow-2xl shadow-black/40">
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--nx-border)] px-5 py-3.5">
          <div className="flex items-center gap-4">
            <h2 id="bot-modal-title" className="text-[16px] font-semibold text-[var(--nx-text)]">{title}</h2>
            <div className="flex gap-1 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-0.5">
              {(['profile', 'ai'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  className={`rounded-lg px-3 py-1 text-[12px] font-medium cursor-pointer ${
                    tab === t ? 'bg-[var(--nx-surface-active)] text-[var(--nx-text)]' : 'text-[var(--nx-text-muted)] hover:text-[var(--nx-text)]'
                  }`}
                >
                  {t === 'profile' ? 'Profile & Mascot' : 'AI Configuration'}
                </button>
              ))}
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close modal" className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="nx-scroll grid flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[minmax(0,1.28fr)_minmax(0,0.9fr)]">
          <div className="min-w-0 space-y-4 p-5 md:border-r md:border-[var(--nx-border)]">
            {tab === 'profile' ? (
              <>
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label htmlFor="bot-name" className="text-[12.5px] font-medium text-[var(--nx-text)]">Bot Name <span className="text-rose-500">*</span></label>
                    <span className="text-[11px] text-[var(--nx-text-muted)]">{form.name.length}/40</span>
                  </div>
                  <input ref={nameInputRef} id="bot-name" type="text" maxLength={40} value={form.name} onChange={(e) => { setForm((f) => ({ ...f, name: e.target.value })); if (error) setError(null); }} placeholder="e.g. Atlas, Research Buddy, Copywriter" className={`h-10 w-full rounded-xl border bg-[var(--nx-surface)] px-3 text-[13.5px] text-[var(--nx-text)] outline-none ${error ? 'border-rose-500' : 'border-[var(--nx-border)] focus:border-[var(--nx-border-strong)]'}`} />
                  {error && <p className="mt-1 text-[12px] text-rose-500">{error}</p>}
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label htmlFor="bot-description" className="text-[12.5px] font-medium text-[var(--nx-text)]">Short Description</label>
                    <span className="text-[11px] text-[var(--nx-text-muted)]">{form.description.length}/140</span>
                  </div>
                  <input id="bot-description" type="text" maxLength={140} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="What is this bot designed to help with?" className="h-10 w-full rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] px-3 text-[13.5px] text-[var(--nx-text)] outline-none focus:border-[var(--nx-border-strong)]" />
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {BOT_CATEGORIES.map((category) => (
                    <button key={category} type="button" onClick={() => setForm((f) => ({ ...f, category }))} className={`rounded-full border px-3 py-1 text-[12px] font-medium cursor-pointer ${form.category === category ? 'border-transparent bg-[var(--nx-primary-bg)] text-[var(--nx-primary-fg)]' : 'border-[var(--nx-border)] bg-[var(--nx-surface)] text-[var(--nx-text-secondary)]'}`}>
                      {category}
                    </button>
                  ))}
                </div>

                <MascotPicker icon={form.icon} color={form.color} avatarColor={form.avatarColor} customColor={form.customColor} hexInput={hexInput} highlight={mode === 'icon'} onSelectIcon={(icon) => setForm((f) => ({ ...f, icon }))} onSelectPreset={handleSelectPreset} onPickCustomColor={handleCustomColorPick} onHexInputChange={handleHexInputChange} onHexInputBlur={() => setHexInput(resolvedColor.hex)} onRestoreOriginal={handleRestoreOriginal} />

                <div className="grid grid-cols-1 gap-2 rounded-xl border border-white/10 bg-[var(--nx-surface)] p-3 sm:grid-cols-2">
                  <div>
                    <p className="mb-1.5 text-[11.5px] font-medium text-[var(--nx-text-secondary)]">Rola agenta</p>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, role: 'orchestrator' }))}
                        className={`flex-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                          form.role === 'orchestrator'
                            ? 'border-cyan-400/45 bg-cyan-500/15 text-cyan-200'
                            : 'border-white/10 bg-[var(--nx-bg)]/50 text-[var(--nx-text-muted)] hover:text-[var(--nx-text)]'
                        }`}
                      >
                        Orchestrator
                      </button>
                      <button
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, role: 'specialist' }))}
                        className={`flex-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                          form.role !== 'orchestrator'
                            ? 'border-white/25 bg-white/10 text-[var(--nx-text)]'
                            : 'border-white/10 bg-[var(--nx-bg)]/50 text-[var(--nx-text-muted)] hover:text-[var(--nx-text)]'
                        }`}
                      >
                        Specialist
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-col justify-between">
                    <p className="mb-1.5 text-[11.5px] font-medium text-[var(--nx-text-secondary)]">Tryb proaktywny</p>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={form.proactive !== false}
                      onClick={() => setForm((f) => ({ ...f, proactive: !(f.proactive !== false) }))}
                      className={`flex h-8 w-full items-center justify-between rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors cursor-pointer ${
                        form.proactive !== false
                          ? 'border-violet-400/40 bg-violet-500/15 text-violet-200'
                          : 'border-white/10 bg-[var(--nx-bg)]/50 text-[var(--nx-text-muted)]'
                      }`}
                    >
                      <span>Proactive</span>
                      <span className="text-[10.5px] font-bold">{form.proactive !== false ? 'ON' : 'OFF'}</span>
                    </button>
                  </div>
                </div>

                <textarea id="bot-instructions" rows={2} value={form.instructions} onChange={(e) => setForm((f) => ({ ...f, instructions: e.target.value }))} placeholder="Optional system instructions..." className="w-full resize-none rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-3 text-[13px] text-[var(--nx-text)] outline-none focus:border-[var(--nx-border-strong)]" />
              </>
            ) : (
              <BotAiConfigSection
                config={form.aiConfig}
                onChange={(aiConfig) => setForm((f) => ({ ...f, aiConfig }))}
              />
            )}
          </div>

          <BotLivePreview name={previewName} description={previewDesc} category={form.category} icon={form.icon} iconLabel={currentIconDef.label} color={form.color} colorLabel={resolvedColor.label} avatarColor={form.avatarColor} customColor={form.customColor} instructions={form.instructions} palette={resolvedColor.palette} />
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-[var(--nx-border)] px-5 py-3.5">
          <button type="button" onClick={onClose} className="h-9 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] px-4 text-[13px] font-medium text-[var(--nx-text-secondary)] cursor-pointer">Cancel</button>
          <button type="submit" className="h-9 rounded-xl bg-[var(--nx-primary-bg)] px-4 text-[13px] font-semibold text-[var(--nx-primary-fg)] hover:bg-[var(--nx-primary-hover)] cursor-pointer">
            {mode === 'create' ? 'Create Bot' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
}
