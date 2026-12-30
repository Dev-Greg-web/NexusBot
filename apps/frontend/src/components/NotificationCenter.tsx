import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  Info,
  Play,
  Plus,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type { Bot } from '../types/bot';
import {
  createScheduleApi,
  deleteNotificationApi,
  deleteScheduleApi,
  fetchNotificationsApi,
  fetchSchedulesApi,
  markAllNotificationsReadApi,
  markNotificationReadApi,
  tickSchedulesNowApi,
  toggleScheduleApi,
  type NotificationItem,
  type ScheduleItem,
} from '../utils/proactiveApi';

interface NotificationCenterProps {
  isOpen: boolean;
  bots: Bot[];
  onClose: () => void;
  onUnreadChange: (count: number) => void;
  onSelectAgent?: (agentId: string) => void;
}

const SEVERITY_ICON = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: XCircle,
} as const;

const SEVERITY_COLOR = {
  info: 'text-sky-400',
  success: 'text-emerald-400',
  warning: 'text-amber-400',
  error: 'text-rose-400',
} as const;

function formatRelative(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function NotificationCenter({
  isOpen,
  bots,
  onClose,
  onUnreadChange,
  onSelectAgent,
}: NotificationCenterProps) {
  const [tab, setTab] = useState<'inbox' | 'schedules'>('inbox');
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newCron, setNewCron] = useState('0 8 * * *');
  const [newPrompt, setNewPrompt] = useState('');
  const [newAgentId, setNewAgentId] = useState('');
  const [showForm, setShowForm] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [notifRes, schedRes] = await Promise.all([fetchNotificationsApi(), fetchSchedulesApi()]);
      setNotifications(notifRes.notifications);
      onUnreadChange(notifRes.unreadCount);
      setSchedules(schedRes.schedules);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [onUnreadChange]);

  useEffect(() => {
    if (!isOpen) return;
    void loadAll();
  }, [isOpen, loadAll]);

  useEffect(() => {
    if (!newAgentId && bots[0]) setNewAgentId(bots[0].id);
  }, [bots, newAgentId]);

  if (!isOpen) return null;

  const handleMarkRead = async (item: NotificationItem) => {
    if (item.readAt) return;
    try {
      const res = await markNotificationReadApi(item.id);
      setNotifications((prev) => prev.map((n) => (n.id === item.id ? res.notification : n)));
      onUnreadChange(res.unreadCount);
    } catch { /* ignore */ }
  };

  const handleMarkAllRead = async () => {
    try {
      const res = await markAllNotificationsReadApi();
      const now = new Date().toISOString();
      setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? now })));
      onUnreadChange(res.unreadCount);
    } catch { /* ignore */ }
  };

  const handleDeleteNotif = async (id: string) => {
    try {
      const res = await deleteNotificationApi(id);
      setNotifications((prev) => prev.filter((n) => n.id !== id));
      onUnreadChange(res.unreadCount);
    } catch { /* ignore */ }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await createScheduleApi({
        name: newName.trim(),
        targetAgentId: newAgentId || bots[0]?.id || '',
        promptTemplate: newPrompt.trim(),
        cronExpr: newCron.trim(),
      });
      setNewName('');
      setNewPrompt('');
      setShowForm(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create schedule.');
    }
  };

  const handleToggleSchedule = async (s: ScheduleItem) => {
    try {
      const res = await toggleScheduleApi(s.id, !s.enabled);
      setSchedules((prev) => prev.map((item) => (item.id === s.id ? { ...item, ...res.schedule } : item)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle schedule.');
    }
  };

  const handleDeleteSchedule = async (id: string) => {
    try {
      await deleteScheduleApi(id);
      setSchedules((prev) => prev.filter((item) => item.id !== id));
    } catch { /* ignore */ }
  };

  const handleTickNow = async () => {
    try {
      await tickSchedulesNowApi();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tick failed.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-[400px] flex-col border-l border-[var(--nx-border)] bg-[var(--nx-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Notification Center"
      >
        <div className="flex h-14 items-center justify-between border-b border-[var(--nx-border)] px-4">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[var(--nx-text)]" />
            <h2 className="text-[14px] font-semibold text-[var(--nx-text)]">Notification Center</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 border-b border-[var(--nx-border)] px-3 py-2">
          <button type="button" onClick={() => setTab('inbox')} className={`rounded-lg px-3 py-1.5 text-[12.5px] font-medium cursor-pointer ${tab === 'inbox' ? 'bg-[var(--nx-primary-bg)] text-[var(--nx-primary-fg)]' : 'text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)]'}`}>
            Inbox ({notifications.filter((n) => !n.readAt).length})
          </button>
          <button type="button" onClick={() => setTab('schedules')} className={`rounded-lg px-3 py-1.5 text-[12.5px] font-medium cursor-pointer ${tab === 'schedules' ? 'bg-[var(--nx-primary-bg)] text-[var(--nx-primary-fg)]' : 'text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)]'}`}>
            Schedules ({schedules.length})
          </button>
          <div className="flex-1" />
          {tab === 'inbox' ? (
            <button type="button" onClick={handleMarkAllRead} title="Mark all read" className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer">
              <CheckCheck className="h-3.5 w-3.5" /> Read all
            </button>
          ) : (
            <div className="flex items-center gap-1">
              <button type="button" onClick={handleTickNow} title="Evaluate due schedules" className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--nx-text-muted)] hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer">
                <Play className="h-3.5 w-3.5" />
              </button>
              <button type="button" onClick={() => setShowForm((v) => !v)} title="New schedule" className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--nx-primary-bg)] text-[var(--nx-primary-fg)] cursor-pointer">
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {error && <div className="mx-3 mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-400">{error}</div>}

        <div className="nx-scroll flex-1 overflow-y-auto p-3 space-y-2">
          {loading && <p className="py-8 text-center text-[12.5px] text-[var(--nx-text-muted)]">Loading...</p>}

          {!loading && tab === 'inbox' && notifications.length === 0 && (
            <div className="py-12 text-center">
              <Bell className="mx-auto mb-2 h-6 w-6 text-[var(--nx-text-muted)] opacity-50" />
              <p className="text-[13px] text-[var(--nx-text-muted)]">No notifications yet.</p>
            </div>
          )}

          {!loading && tab === 'inbox' && notifications.map((n) => {
            const Icon = SEVERITY_ICON[n.severity] ?? Info;
            return (
              <div
                key={n.id}
                onClick={() => void handleMarkRead(n)}
                className={`group rounded-xl border p-3 transition-colors cursor-pointer ${n.readAt ? 'border-[var(--nx-border)] bg-transparent opacity-75' : 'border-[var(--nx-border-strong)] bg-[var(--nx-sidebar)]'}`}
              >
                <div className="flex items-start gap-2.5">
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${SEVERITY_COLOR[n.severity]}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[12.5px] font-semibold text-[var(--nx-text)]">{n.title}</p>
                      <span className="shrink-0 text-[10.5px] text-[var(--nx-text-muted)]">{formatRelative(n.createdAt)}</span>
                    </div>
                    {n.body && <p className="mt-0.5 line-clamp-2 text-[12px] text-[var(--nx-text-secondary)]">{n.body}</p>}
                    {n.agentId && onSelectAgent && (
                      <button type="button" onClick={(e) => { e.stopPropagation(); onSelectAgent(n.agentId!); onClose(); }} className="mt-1.5 text-[11px] font-medium text-sky-400 hover:underline cursor-pointer">
                        Open agent →
                      </button>
                    )}
                  </div>
                  <button type="button" onClick={(e) => { e.stopPropagation(); void handleDeleteNotif(n.id); }} aria-label="Delete notification" className="opacity-0 group-hover:opacity-100 rounded p-1 text-[var(--nx-text-muted)] hover:text-rose-400 cursor-pointer">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}

          {!loading && tab === 'schedules' && showForm && (
            <form onSubmit={handleCreateSchedule} className="space-y-2 rounded-xl border border-[var(--nx-border-strong)] bg-[var(--nx-sidebar)] p-3">
              <input value={newName} onChange={(e) => setNewName(e.target.value)} required placeholder="Schedule name (e.g. Morning briefing)" className="h-8 w-full rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 text-[12.5px] text-[var(--nx-text)] outline-none" />
              <div className="flex gap-2">
                <input value={newCron} onChange={(e) => setNewCron(e.target.value)} required placeholder="0 8 * * *" className="h-8 flex-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2.5 font-mono text-[12px] text-[var(--nx-text)] outline-none" />
                <select value={newAgentId} onChange={(e) => setNewAgentId(e.target.value)} className="h-8 flex-1 rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] px-2 text-[12px] text-[var(--nx-text)] outline-none">
                  {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <textarea value={newPrompt} onChange={(e) => setNewPrompt(e.target.value)} required rows={2} placeholder="Task prompt..." className="w-full rounded-lg border border-[var(--nx-border)] bg-[var(--nx-surface)] p-2 text-[12px] text-[var(--nx-text)] outline-none" />
              <button type="submit" className="h-8 w-full rounded-lg bg-[var(--nx-primary-bg)] text-[12.5px] font-semibold text-[var(--nx-primary-fg)] cursor-pointer">Save Schedule (UTC)</button>
            </form>
          )}

          {!loading && tab === 'schedules' && schedules.length === 0 && !showForm && (
            <div className="py-12 text-center">
              <Clock className="mx-auto mb-2 h-6 w-6 text-[var(--nx-text-muted)] opacity-50" />
              <p className="text-[13px] text-[var(--nx-text-muted)]">No cron schedules yet.</p>
            </div>
          )}

          {!loading && tab === 'schedules' && schedules.map((s) => (
            <div key={s.id} className="rounded-xl border border-[var(--nx-border)] bg-[var(--nx-sidebar)] p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-[12.5px] font-semibold text-[var(--nx-text)]">{s.trigger?.name ?? s.triggerId}</p>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => void handleToggleSchedule(s)} className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium cursor-pointer ${s.enabled ? 'bg-emerald-500/15 text-emerald-400' : 'bg-[var(--nx-surface-hover)] text-[var(--nx-text-muted)]'}`}>
                    {s.enabled ? 'Active' : 'Paused'}
                  </button>
                  <button type="button" onClick={() => void handleDeleteSchedule(s.id)} aria-label="Delete schedule" className="rounded p-1 text-[var(--nx-text-muted)] hover:text-rose-400 cursor-pointer">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--nx-text-muted)]">
                <code className="rounded bg-[var(--nx-surface)] px-1.5 py-0.5 font-mono">{s.cronExpr}</code>
                <span>Next: {new Date(s.nextRunAt).toLocaleString()}</span>
              </div>
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}
