import { useCallback, useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import {
  deleteMissionApi,
  listMissionsApi,
  missionActionApi,
  type PersistentMission,
} from '../../utils/missionsApi';
import { PersistentMissionCard } from './PersistentMissionCard';

export function PersistentMissionsSection() {
  const [missions, setMissions] = useState<PersistentMission[]>([]);
  const [openReportId, setOpenReportId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setMissions(await listMissionsApi());
    } catch { /* ignore */ }
  }, []);

  const hasRunning = missions.some((m) => m.status === 'running');

  useEffect(() => {
    void refresh();
    const intervalMs = hasRunning ? 3_000 : 15_000;
    const t = window.setInterval(() => {
      void refresh();
    }, intervalMs);
    return () => window.clearInterval(t);
  }, [refresh, hasRunning]);

  const act = async (
    id: string,
    op: 'pause' | 'resume' | 'approve' | 'run-now' | 'complete' | 'cancel',
  ) => {
    setBusyId(id);
    try {
      const updated = await missionActionApi(id, op);
      if (op === 'complete') setOpenReportId(updated.id);
      await refresh();
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (id: string) => {
    setBusyId(id);
    try {
      await deleteMissionApi(id);
      if (openReportId === id) setOpenReportId(null);
      await refresh();
    } finally {
      setBusyId(null);
    }
  };

  if (missions.length === 0) return null;

  return (
    <section className="mb-5 space-y-2.5">
      <div className="flex items-center gap-2">
        <Clock className="h-4 w-4 text-emerald-400" />
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
          Misje w tle — PERSISTENT ({missions.length})
        </h3>
      </div>

      <div className="space-y-2.5">
        {missions.map((m) => (
          <PersistentMissionCard
            key={m.id}
            mission={m}
            busy={busyId === m.id}
            showReport={openReportId === m.id && Boolean(m.finalReport)}
            onAction={(id, op) => { void act(id, op); }}
            onToggleReport={(id) => setOpenReportId(openReportId === id ? null : id)}
            onDelete={(id) => { void remove(id); }}
          />
        ))}
      </div>
    </section>
  );
}
