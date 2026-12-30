import React, { useState } from 'react';
import { GitBranch, ListChecks } from 'lucide-react';
import { OrchestrationPanel } from './orchestrator/OrchestrationPanel';
import { TaskObservabilityCenter } from './tasks/TaskObservabilityCenter';

interface MissionControlPanelProps {
  onSelectBot: (botId: string) => void;
}

export const MissionControlPanel: React.FC<MissionControlPanelProps> = ({ onSelectBot }) => {
  const [tab, setTab] = useState<'tasks' | 'orchestration'>('tasks');

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--nx-bg)]">
      <div className="flex shrink-0 items-center justify-between border-b border-[var(--nx-border)] bg-[var(--nx-panel)] px-5 py-3">
        <div>
          <h1 className="text-[15px] font-semibold tracking-tight text-[var(--nx-text)]">Mission Control</h1>
          <p className="text-[11.5px] text-[var(--nx-text-muted)]">
            Zadania w tle, obserwowalność wykonań i orkiestracja DAG
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-1">
          <button
            type="button"
            onClick={() => setTab('tasks')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition cursor-pointer ${
              tab === 'tasks'
                ? 'bg-[#3B82F6]/15 text-[#3B82F6]'
                : 'text-[var(--nx-text-secondary)] hover:text-[var(--nx-text)]'
            }`}
          >
            <ListChecks className="h-3.5 w-3.5" /> Zadania i Obserwowalność
          </button>
          <button
            type="button"
            onClick={() => setTab('orchestration')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition cursor-pointer ${
              tab === 'orchestration'
                ? 'bg-[#3B82F6]/15 text-[#3B82F6]'
                : 'text-[var(--nx-text-secondary)] hover:text-[var(--nx-text)]'
            }`}
          >
            <GitBranch className="h-3.5 w-3.5" /> Orkiestracja DAG
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {tab === 'tasks' ? (
          <TaskObservabilityCenter embedded />
        ) : (
          <OrchestrationPanel embedded onClose={() => setTab('tasks')} onSelectBot={onSelectBot} />
        )}
      </div>
    </div>
  );
};
