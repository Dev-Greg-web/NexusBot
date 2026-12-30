import { ChevronUp, Globe, Rocket, Sparkles } from 'lucide-react';
import type { ModelProviderKey } from '../services/models';
import { EFFORT_LABELS, type EffortLevel, type GroupedModel } from '../utils/modelGrouping';

export type ModelHealthTone = 'ok' | 'cooldown' | 'missing';

interface ModelSelectorTriggerProps {
  activeGroup: GroupedModel | null;
  activeEffort: EffortLevel | null;
  healthTone: ModelHealthTone;
  isOpen: boolean;
  disabled?: boolean;
  onToggle: () => void;
}

const PROVIDER_SHORT: Record<ModelProviderKey, string> = {
  'google-gemini': 'Gemini',
  groq: 'Groq',
  openrouter: 'OR',
  antigravity: 'AGY',
  ollama: 'Ollama',
};

const HEALTH_DOT: Record<ModelHealthTone, string> = {
  ok: 'bg-emerald-400',
  cooldown: 'bg-amber-400',
  missing: 'bg-rose-400',
};

const HEALTH_TITLE: Record<ModelHealthTone, string> = {
  ok: 'Provider ready',
  cooldown: 'Model/provider on cooldown',
  missing: 'API key missing or disconnected',
};

function ProviderBadgeIcon({ provider, className }: { provider: ModelProviderKey; className?: string }) {
  if (provider === 'google-gemini') return <Sparkles className={className} />;
  if (provider === 'openrouter') return <Globe className={className} />;
  return <Rocket className={className} />;
}

export function ModelSelectorTrigger({
  activeGroup,
  activeEffort,
  healthTone,
  isOpen,
  disabled,
  onToggle,
}: ModelSelectorTriggerProps) {
  const provider = activeGroup?.provider ?? 'google-gemini';
  const displayName = activeGroup?.displayName ?? 'Select model';
  const fullTitle = `${PROVIDER_SHORT[provider]} · ${displayName}${activeEffort ? ` · ${EFFORT_LABELS[activeEffort]}` : ''} (${HEALTH_TITLE[healthTone]})`;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onToggle}
      aria-haspopup="dialog"
      aria-expanded={isOpen}
      aria-label={`Select model: ${displayName}`}
      title={fullTitle}
      className={`flex h-9 max-w-[300px] items-center gap-1.5 rounded-xl border px-3 text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-40 ${
        isOpen
          ? 'border-[#3B82F6]/60 bg-[#1B1B20] text-zinc-100'
          : 'border-white/[0.08] bg-[#141417] text-zinc-200 hover:border-white/[0.16] hover:bg-[#1B1B20]'
      }`}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${HEALTH_DOT[healthTone]}`}
        title={HEALTH_TITLE[healthTone]}
      />
      <ProviderBadgeIcon provider={provider} className="h-3 w-3 shrink-0 text-[#3B82F6]" />
      <span className="max-w-[165px] truncate sm:max-w-[205px]">{displayName}</span>
      {activeEffort && (
        <span className="shrink-0 text-[11.5px] font-normal text-zinc-400">
          · {EFFORT_LABELS[activeEffort]}
        </span>
      )}
      <ChevronUp
        className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform ${
          isOpen ? 'rotate-180' : ''
        }`}
      />
    </button>
  );
}
