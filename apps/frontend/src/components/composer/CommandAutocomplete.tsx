import {
  Brain,
  Code2,
  Cpu,
  FileSearch,
  Globe,
  ListChecks,
  Monitor,
  Sparkles,
  Terminal,
} from 'lucide-react';

export interface AutocompleteItem {
  id: string;
  name: string;
  description: string;
  icon: string;
}

interface CommandAutocompleteProps {
  trigger: '@' | '/';
  items: AutocompleteItem[];
  selectedIndex: number;
  onSelect: (item: AutocompleteItem) => void;
  onHover: (index: number) => void;
}

function ItemIcon({ id, className }: { id: string; className?: string }) {
  switch (id) {
    case 'computer-use': return <Monitor className={className} />;
    case 'files': return <FileSearch className={className} />;
    case 'memory':
    case 'upgrade_memory': return <Brain className={className} />;
    case 'web_search': return <Globe className={className} />;
    case 'code_runner': return <Code2 className={className} />;
    case 'system_info': return <Cpu className={className} />;
    case 'summarize': return <ListChecks className={className} />;
    case 'review': return <Sparkles className={className} />;
    default: return <Terminal className={className} />;
  }
}

export function CommandAutocomplete({
  trigger,
  items,
  selectedIndex,
  onSelect,
  onHover,
}: CommandAutocompleteProps) {
  if (items.length === 0) return null;
  const isTool = trigger === '@';

  return (
    <div
      role="listbox"
      aria-label={isTool ? 'Narzędzia' : 'Skille'}
      className="absolute bottom-full left-0 right-0 z-50 mb-2 overflow-hidden rounded-2xl border border-white/12 bg-[var(--nx-surface)] shadow-2xl shadow-black/55"
    >
      <div className="flex items-center justify-between border-b border-white/[0.08] px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--nx-text-muted)]">
        <span>{isTool ? 'Narzędzia (@)' : 'Skille (/)'}</span>
        <span className="font-normal normal-case tracking-normal opacity-80">
          ↑↓ nawiguj · Enter/Tab wybierz · Esc zamknij
        </span>
      </div>
      <div className="nx-scroll max-h-[240px] overflow-y-auto p-1.5">
        {items.map((item, idx) => {
          const active = idx === selectedIndex;
          return (
            <button
              key={`${trigger}${item.id}`}
              type="button"
              role="option"
              aria-selected={active}
              onMouseEnter={() => onHover(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(item);
              }}
              className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer ${
                active
                  ? 'bg-cyan-500/15 text-[var(--nx-text)]'
                  : 'text-[var(--nx-text-secondary)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)]'
              }`}
            >
              <div
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                  active
                    ? 'border-cyan-400/40 bg-cyan-500/15 text-cyan-300'
                    : 'border-white/10 bg-white/[0.04] text-[var(--nx-text-muted)]'
                }`}
              >
                <ItemIcon id={item.icon} className="h-3.5 w-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`font-mono text-[12px] font-semibold ${
                      isTool ? 'text-cyan-300' : 'text-violet-300'
                    }`}
                  >
                    {trigger}{item.name}
                  </span>
                </div>
                <p className="truncate text-[11.5px] text-[var(--nx-text-muted)]">
                  {item.description}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
