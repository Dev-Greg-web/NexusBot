import { BookOpen, Film, FolderOpen, Globe, Monitor, Presentation, ShieldAlert, Sparkles, Video } from 'lucide-react';
import type { ComputeriusSpecializationStatus } from '../../utils/computerUseApi';

interface SpecializationsTabProps {
  specializations: ComputeriusSpecializationStatus[];
}

const STATUS_STYLE: Record<ComputeriusSpecializationStatus['status'], string> = {
  ready: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  working: 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200',
  blocked: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  unavailable: 'border-white/10 bg-white/[0.04] text-[var(--nx-text-muted)]',
};

const STATUS_LABEL: Record<ComputeriusSpecializationStatus['status'], string> = {
  ready: 'Ready',
  working: 'Working',
  blocked: 'Blocked',
  unavailable: 'Unavailable',
};

function SpecIcon({ id }: { id: string }) {
  const cls = 'h-4 w-4 text-cyan-300';
  if (id === 'notebooklm') return <BookOpen className={cls} />;
  if (id === 'gemini') return <Sparkles className={cls} />;
  if (id === 'video-editing') return <Film className={cls} />;
  if (id === 'davinci-resolve') return <Video className="h-4 w-4 text-violet-300" />;
  if (id === 'browser') return <Globe className={cls} />;
  if (id === 'filesystem') return <FolderOpen className={cls} />;
  if (id === 'presentation') return <Presentation className={cls} />;
  return <Monitor className={cls} />;
}

export function SpecializationsTab({ specializations }: SpecializationsTabProps) {
  if (specializations.length === 0) {
    return (
      <div className="rounded-xl border border-[var(--nx-border)] bg-[var(--nx-surface)] p-6 text-center text-[13px] text-[var(--nx-text-muted)]">
        No Computerius specialization status reported yet.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[13.5px] font-semibold text-[var(--nx-text)]">Computerius Specializations</h3>
          <p className="text-[11.5px] text-[var(--nx-text-muted)]">
            Unified subtools managed by NEXUS Orchestrator (`@computerius &lt;module&gt;` or automatic routing).
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {specializations.map((spec) => (
          <div
            key={spec.id}
            className={`rounded-xl border bg-[var(--nx-surface)] p-3.5 transition-colors ${
              spec.parentId ? 'border-violet-400/25 md:ml-4' : 'border-[var(--nx-border)]'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[var(--nx-bg)]">
                  <SpecIcon id={spec.id} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[13px] font-semibold text-[var(--nx-text)]">{spec.name}</span>
                    {spec.parentId && (
                      <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-violet-300">
                        under {spec.parentId}
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-[10px] text-[var(--nx-text-muted)]">@computerius {spec.id}</p>
                </div>
              </div>
              <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${STATUS_STYLE[spec.status]}`}>
                {STATUS_LABEL[spec.status]}
              </span>
            </div>

            {spec.detail && (
              <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--nx-text-secondary)]">{spec.detail}</p>
            )}

            {spec.currentOperation && (
              <p className="mt-1.5 rounded-lg border border-cyan-400/25 bg-cyan-500/10 px-2 py-1 font-mono text-[10.5px] text-cyan-200">
                Active: {spec.currentOperation}
              </p>
            )}

            {spec.lastError && (
              <p className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{spec.lastError}</span>
              </p>
            )}

            <div className="mt-2.5 flex flex-wrap gap-1">
              {spec.capabilities.length > 0 ? (
                spec.capabilities.map((cap) => (
                  <span key={cap} className="rounded-md border border-white/10 bg-[var(--nx-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--nx-text-secondary)]">
                    {cap}
                  </span>
                ))
              ) : (
                <span className="text-[10.5px] text-[var(--nx-text-muted)]">No active capabilities detected</span>
              )}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-white/[0.06] pt-2">
              <span className="text-[10px] text-[var(--nx-text-muted)]">Permissions:</span>
              {spec.requiredPermissions.map((p) => (
                <span key={p} className="rounded bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--nx-text-muted)]">
                  {p}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
