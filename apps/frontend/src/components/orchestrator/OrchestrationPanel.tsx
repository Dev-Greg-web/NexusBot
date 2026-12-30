import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../utils/apiClient';
import { subscribeSse } from '../../utils/sseClient';
import { ArrowRight, CheckCircle2, Clock, Loader2, MessageSquare, Network, X, XCircle } from 'lucide-react';

interface RegistryEntry {
  id: string;
  name: string;
  description: string;
  category: string;
  role: string;
  isSystem: boolean;
  proactive: boolean;
  availability: 'available' | 'busy' | 'unavailable';
  activeTaskCount: number;
  recentSuccessRate: number;
}

interface PlanTask {
  id: string;
  agentId: string;
  status: string;
  prompt: string;
  selectionReason?: string;
}

interface PlanItem {
  id: string;
  userPrompt: string;
  status: string;
  summary?: string;
  createdAt: string;
  childTasks: PlanTask[];
}

interface AgentMsg {
  id: string;
  fromAgentId: string;
  toAgentId: string;
  messageType: string;
  content: string;
  createdAt: string;
}

interface OrchestrationPanelProps {
  onSelectBot?: (botId: string) => void;
  onClose: () => void;
  embedded?: boolean;
}

function statusBadge(status: string) {
  if (status === 'completed') return 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300';
  if (status === 'running' || status === 'queued') return 'border-cyan-400/30 bg-cyan-500/10 text-cyan-300';
  if (status === 'partial') return 'border-amber-400/30 bg-amber-500/10 text-amber-300';
  return 'border-rose-400/30 bg-rose-500/10 text-rose-300';
}

export function OrchestrationPanel({ onSelectBot, onClose, embedded = false }: OrchestrationPanelProps) {
  const [tab, setTab] = useState<'plans' | 'network' | 'messages'>('network');
  const [registry, setRegistry] = useState<RegistryEntry[]>([]);
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [messages, setMessages] = useState<AgentMsg[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const [orchRes, msgRes] = await Promise.all([
        apiFetch('/api/orchestrator'),
        apiFetch('/api/agent-messages?limit=40'),
      ]);
      if (orchRes.ok) {
        const data = (await orchRes.json()) as { registry?: RegistryEntry[]; plans?: PlanItem[] };
        setRegistry(data.registry ?? []);
        setPlans(data.plans ?? []);
      }
      if (msgRes.ok) {
        const data = (await msgRes.json()) as { messages?: AgentMsg[] };
        setMessages(data.messages ?? []);
      }
    } catch {
      // Backend offline
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const unsubscribe = subscribeSse((data) => {
      if (
        data.type?.startsWith('orchestration.') ||
        data.type?.startsWith('task.') ||
        data.type === 'agent.message' ||
        data.type?.startsWith('agent.') ||
        data.type?.startsWith('goal.')
      ) {
        void load();
      }
    });
    return () => unsubscribe();
  }, [load]);

  const nameFor = (id: string) => registry.find((r) => r.id === id)?.name ?? id;

  const renderAgents = () => registry.map((a) => (
    <button key={a.id} type="button" onClick={() => onSelectBot?.(a.id)} className="w-full rounded-xl border border-white/[0.08] bg-[#141417] p-3 text-left transition-colors hover:border-[#3B82F6]/45 cursor-pointer">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[12.5px] font-semibold text-zinc-100">{a.name}</span>
        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-semibold ${
          a.availability === 'available' ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
            : a.availability === 'busy' ? 'border-amber-400/30 bg-amber-500/10 text-amber-300'
              : 'border-zinc-500/30 bg-zinc-500/10 text-zinc-400'
        }`}>{a.availability}</span>
      </div>
      <p className="mt-1 truncate text-[11px] text-zinc-400">{a.category} · {a.role}</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px] text-zinc-500">
        <span>Load: {a.activeTaskCount}</span><span>· Success: {Math.round(a.recentSuccessRate * 100)}%</span>
        {a.proactive && <span className="text-violet-300">· Proactive</span>}
      </div>
    </button>
  ));

  const renderPlans = () => plans.length === 0
    ? <p className="py-8 text-center text-[12px] text-zinc-500">Brak zapisanych planów orkiestracji.</p>
    : plans.map((p) => (
      <div key={p.id} className="space-y-2 rounded-xl border border-white/[0.08] bg-[#141417] p-3">
        <div className="flex items-start justify-between gap-2">
          <p className="line-clamp-2 text-[12px] font-medium text-zinc-100">{p.userPrompt}</p>
          <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[9.5px] font-semibold ${statusBadge(p.status)}`}>{p.status}</span>
        </div>
        {p.summary && <p className="text-[10.5px] text-zinc-400">{p.summary}</p>}
        <div className="space-y-1 border-t border-white/[0.06] pt-1.5">
          {p.childTasks.map((t) => (
            <div key={t.id} className="flex items-center gap-1.5 text-[11px]">
              {t.status === 'completed' ? <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                : t.status === 'failed' ? <XCircle className="h-3 w-3 shrink-0 text-rose-400" />
                  : <Clock className="h-3 w-3 shrink-0 text-[#3B82F6]" />}
              <span className="truncate font-medium text-blue-300">{nameFor(t.agentId)}</span>
              <span className="truncate text-zinc-400">{t.prompt}</span>
            </div>
          ))}
        </div>
      </div>
    ));

  const renderMessages = () => messages.length === 0
    ? <p className="py-8 text-center text-[12px] text-zinc-500">Brak wiadomości między agentami.</p>
    : messages.map((m) => (
      <div key={m.id} className="space-y-1 rounded-xl border border-white/[0.08] bg-[#141417] p-3">
        <div className="flex items-center gap-1 text-[11px] font-medium">
          <MessageSquare className="h-3 w-3 text-[#3B82F6]" />
          <button type="button" onClick={() => onSelectBot?.(m.fromAgentId)} className="truncate text-zinc-100 hover:text-blue-300 cursor-pointer">{nameFor(m.fromAgentId)}</button>
          <ArrowRight className="h-3 w-3 shrink-0 text-zinc-500" />
          <button type="button" onClick={() => onSelectBot?.(m.toAgentId)} className="truncate text-blue-300 hover:underline cursor-pointer">{nameFor(m.toAgentId)}</button>
          <span className="ml-auto rounded bg-[#1B1B20] px-1.5 py-0.5 text-[9.5px] text-zinc-400">{m.messageType}</span>
        </div>
        <p className="whitespace-pre-wrap text-[11.5px] leading-relaxed text-zinc-300">{m.content}</p>
      </div>
    ));

  if (embedded) {
    return (
      <div className="grid h-full grid-cols-1 gap-4 overflow-y-auto bg-[#0A0A0C] p-5 lg:grid-cols-3">
        <section className="flex min-h-0 flex-col gap-2.5 rounded-2xl border border-white/[0.08] bg-[#0F0F13] p-4">
          <h3 className="text-[12px] font-semibold uppercase tracking-wider text-zinc-400">Agenci i dostępność ({registry.length})</h3>
          <div className="nx-scroll space-y-2 overflow-y-auto">{loading ? <p className="py-6 text-center text-xs text-zinc-500">Ładowanie…</p> : renderAgents()}</div>
        </section>
        <section className="flex min-h-0 flex-col gap-2.5 rounded-2xl border border-white/[0.08] bg-[#0F0F13] p-4">
          <h3 className="text-[12px] font-semibold uppercase tracking-wider text-zinc-400">Plany Orkiestracji DAG ({plans.length})</h3>
          <div className="nx-scroll space-y-2 overflow-y-auto">{loading ? <p className="py-6 text-center text-xs text-zinc-500">Ładowanie…</p> : renderPlans()}</div>
        </section>
        <section className="flex min-h-0 flex-col gap-2.5 rounded-2xl border border-white/[0.08] bg-[#0F0F13] p-4">
          <h3 className="text-[12px] font-semibold uppercase tracking-wider text-zinc-400">Komunikacja między agentami ({messages.length})</h3>
          <div className="nx-scroll space-y-2 overflow-y-auto">{loading ? <p className="py-6 text-center text-xs text-zinc-500">Ładowanie…</p> : renderMessages()}</div>
        </section>
      </div>
    );
  }

  return (
    <aside
      aria-label="Sieć agentów i orkiestracja"
      className="flex h-full w-full shrink-0 flex-col border-l border-white/[0.08] bg-[#0F0F13] sm:w-[340px]"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-3.5">
        <div className="flex items-center gap-2">
          <Network className="h-4 w-4 text-[#3B82F6]" />
          <div>
            <h2 className="text-[13px] font-semibold text-zinc-100">Orchestration Network</h2>
            <p className="text-[10.5px] text-zinc-400">Live backend state</p>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close network panel" className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 cursor-pointer">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex gap-1 border-b border-white/[0.08] p-2">
        {(['network', 'plans', 'messages'] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} className={`flex-1 rounded-lg px-2 py-1.5 text-[11.5px] font-medium transition-colors cursor-pointer ${tab === t ? 'bg-[#3B82F6]/15 text-blue-200' : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'}`}>
            {t === 'network' ? `Agents (${registry.length})` : t === 'plans' ? `Plans (${plans.length})` : `Msgs (${messages.length})`}
          </button>
        ))}
      </div>
      <div className="nx-scroll flex-1 space-y-2 overflow-y-auto p-2.5">
        {loading ? <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-zinc-400"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading network…</div>
          : tab === 'network' ? renderAgents() : tab === 'plans' ? renderPlans() : renderMessages()}
      </div>
    </aside>
  );
}
