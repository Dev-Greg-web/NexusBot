import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { createSchedule, listSchedules, listWorkflows, type WorkflowTemplate } from '../../utils/workflowsApi.ts';
import { fetchAgentsApi } from '../../utils/agentsApi.ts';

const PRESETS = [
  { label: 'Codziennie 08:00', cron: '0 8 * * *' },
  { label: 'Pn–Pt 08:30', cron: '30 8 * * 1-5' },
  { label: 'Co poniedziałek 09:00', cron: '0 9 * * 1' },
  { label: 'Co godzinę', cron: '0 * * * *' },
];

export const ScheduleManager: React.FC = () => {
  const [schedules, setSchedules] = useState<Array<Record<string, unknown>>>([]);
  const [workflows, setWorkflows] = useState<WorkflowTemplate[]>([]);
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([]);
  const [name, setName] = useState('Poranny briefing');
  const [cron, setCron] = useState('0 8 * * *');
  const [targetType, setTargetType] = useState<'workflow' | 'agent'>('workflow');
  const [targetId, setTargetId] = useState('');

  const refresh = () => listSchedules().then(setSchedules).catch(() => {});

  useEffect(() => {
    refresh();
    listWorkflows().then(setWorkflows).catch(() => {});
    fetchAgentsApi().then((list) => setAgents(list.map((a) => ({ id: a.id, name: a.name })))).catch(() => {});
  }, []);

  const handleAdd = async () => {
    await createSchedule({
      name,
      cron,
      timezone: 'Europe/Warsaw',
      ...(targetType === 'workflow' && targetId ? { workflowId: targetId } : {}),
      ...(targetType === 'agent' && targetId ? { agentId: targetId } : {}),
    } as { name: string; cron: string; timezone?: string });
    refresh();
  };

  return (
    <div className="flex flex-col gap-3 text-xs">
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button
            key={p.cron}
            type="button"
            onClick={() => setCron(p.cron)}
            className={`rounded-lg px-2.5 py-1 cursor-pointer ${cron === p.cron ? 'bg-indigo-600 text-white' : 'bg-white/5 text-zinc-300'}`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <select
          value={targetType}
          onChange={(e) => { setTargetType(e.target.value as 'workflow' | 'agent'); setTargetId(''); }}
          className="rounded-lg border border-white/10 bg-zinc-950 px-2 py-1.5"
        >
          <option value="workflow">Przepływ</option>
          <option value="agent">Agent</option>
        </select>
        <select
          value={targetId}
          onChange={(e) => setTargetId(e.target.value)}
          className="flex-1 rounded-lg border border-white/10 bg-zinc-950 px-2 py-1.5"
        >
          <option value="">Wybierz cel...</option>
          {(targetType === 'workflow' ? workflows : agents).map((item) => (
            <option key={item.id} value={item.id}>{item.name}</option>
          ))}
        </select>
      </div>
      <div className="flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="flex-1 rounded-lg border border-white/10 bg-zinc-950 px-2.5 py-1.5"
        />
        <input
          value={cron}
          onChange={(e) => setCron(e.target.value)}
          className="w-28 rounded-lg border border-white/10 bg-zinc-950 px-2.5 py-1.5 font-mono"
        />
        <button type="button" onClick={handleAdd} className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white cursor-pointer">
          Zaplanuj
        </button>
      </div>
      <div className="grid gap-1.5">
        {schedules.map((s) => (
          <div key={String(s.id)} className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 px-3 py-2">
            <span className="flex items-center gap-2 font-medium text-zinc-100">
              <Clock className="h-3.5 w-3.5 text-indigo-400" />
              {String(s.name)}
            </span>
            <span className="font-mono text-zinc-400">{String(s.cron_expr ?? s.cron ?? '')}</span>
          </div>
        ))}
      </div>
    </div>
  );
};
