interface TabItemLike {
  id: string;
  name: string;
}

export function WorkflowTabsBar(props: {
  tabs: TabItemLike[];
  activeTabId: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
}) {
  const { tabs, activeTabId, onSelect, onClose } = props;
  if (tabs.length <= 1) return null;
  return (
    <div className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.06] bg-[#101013] px-3 py-1">
      {tabs.map((tab) => (
        <div
          key={tab.id}
          className={`flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] ${tab.id === activeTabId ? 'bg-[#1D1D22] text-zinc-100' : 'text-zinc-400 hover:bg-white/[0.04]'}`}
        >
          <button type="button" onClick={() => onSelect(tab.id)} className="max-w-[140px] truncate cursor-pointer">
            {tab.name}
          </button>
          <button
            type="button"
            aria-label={`Zamknij ${tab.name}`}
            onClick={() => onClose(tab.id)}
            className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
