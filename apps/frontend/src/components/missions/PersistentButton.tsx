import { useState } from 'react';
import { Clock } from 'lucide-react';
import { PersistentMissionModal } from './PersistentMissionModal';

export function PersistentButton({ agentId }: { agentId?: string }) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="PERSISTENT"
        data-testid="persistent-mission-trigger"
        title="PERSISTENT — uruchom autonomiczną misję w tle (do 8–12h)"
        className="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 text-[11.5px] font-medium text-emerald-200 transition-colors hover:bg-emerald-500/20 cursor-pointer"
      >
        <Clock className="h-3.5 w-3.5" />
        <span className="hidden 2xl:inline">PERSISTENT</span>
      </button>
      {open && (
        <PersistentMissionModal
          agentId={agentId}
          onClose={() => setOpen(false)}
          onCreated={(m) => {
            setNotice(`Uruchomiono misję: ${m.title}`);
            window.setTimeout(() => setNotice(null), 4000);
          }}
        />
      )}
      {notice && (
        <div role="status" className="fixed bottom-5 right-5 z-[110] rounded-xl border border-emerald-500/35 bg-[#141417] px-3.5 py-2 text-xs font-medium text-emerald-200 shadow-2xl">
          {notice}
        </div>
      )}
    </>
  );
}
