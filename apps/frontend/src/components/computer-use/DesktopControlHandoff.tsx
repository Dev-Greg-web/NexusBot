import { useCallback, useEffect, useRef, useState } from 'react';
import { LockKeyhole, MousePointer2, ShieldAlert, X } from 'lucide-react';
import { subscribeSse } from '../../utils/sseClient';
import { nextReopenRequestAfterDecision, shouldResetDismissedNotice } from '../../utils/desktopControlHandoffState';
import { getLiveStatus, startLiveSession, stopLiveSession, type LiveSessionSnapshot } from '../../utils/liveApi';
import { NexusLiveModeBar, type NexusDesktopMode } from '../live/NexusLiveModeBar';
import {
  fetchComputerUseStatus,
  reclaimDesktopControl,
  resolveDesktopControlRequest,
  type ComputerUseStatus,
  type DesktopControlRequestDecision,
} from '../../utils/computerUseApi';

export function DesktopControlHandoff() {
  const [status, setStatus] = useState<ComputerUseStatus | null>(null);
  const [liveSnapshot, setLiveSnapshot] = useState<LiveSessionSnapshot | null>(null);
  const [activeMode, setActiveMode] = useState<NexusDesktopMode>('COMPUTER_USE');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissedControlNotice, setDismissedControlNotice] = useState(false);
  const [reopenDeferredRequest, setReopenDeferredRequest] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const reqSeqRef = useRef(0);
  const sseTimerRef = useRef<number | null>(null);
  const prevControlRef = useRef<{ state: string | null; reason: string | null }>({ state: null, reason: null });

  const applyStatus = useCallback((next: ComputerUseStatus) => {
    const nextState = next.desktopControl?.state ?? null;
    const nextReason = next.desktopControl?.reason ?? null;
    if (shouldResetDismissedNotice({
      prevState: prevControlRef.current.state,
      prevReason: prevControlRef.current.reason,
      nextState,
      nextReason,
      dismissedControlNotice: true,
    })) {
      setDismissedControlNotice(false);
    }
    prevControlRef.current = { state: nextState, reason: nextReason };
    if (!next.desktopControlRequest) setReopenDeferredRequest(null);
    setStatus(next);
  }, []);

  const refresh = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    try {
      const [res, liveRes] = await Promise.all([
        fetchComputerUseStatus({ includeScreenshot: false }),
        getLiveStatus().catch(() => null),
      ]);
      if (!mountedRef.current || seq !== reqSeqRef.current) return;
      applyStatus(res.status);
      if (liveRes) setLiveSnapshot(liveRes);
    } catch { /* The main task UI remains usable while the local backend reconnects. */ }
  }, [applyStatus]);

  useEffect(() => {
    mountedRef.current = true;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1800);
    const unsubscribe = subscribeSse((event) => {
      if (!event.type?.startsWith('computer.') && !event.type?.startsWith('desktop.control_')) return;
      if (sseTimerRef.current) window.clearTimeout(sseTimerRef.current);
      sseTimerRef.current = window.setTimeout(() => { sseTimerRef.current = null; void refresh(); }, 100);
    });
    return () => {
      mountedRef.current = false;
      window.clearInterval(timer);
      if (sseTimerRef.current) window.clearTimeout(sseTimerRef.current);
      unsubscribe();
    };
  }, [refresh]);

  const decide = async (id: string, decision: DesktopControlRequestDecision) => {
    setBusy(true);
    setError(null);
    try {
      const next = await resolveDesktopControlRequest(id, decision);
      if (!mountedRef.current) return;
      setReopenDeferredRequest((cur) => nextReopenRequestAfterDecision(cur, id, decision));
      applyStatus(next);
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : 'Nie udało się zapisać decyzji.');
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const reclaim = async () => {
    const prev = status;
    setBusy(true);
    setError(null);
    setDismissedControlNotice(false);
    if (status?.desktopControl) setStatus({ ...status, desktopControl: { ...status.desktopControl, state: 'RELEASING' } });
    try {
      const next = await reclaimDesktopControl();
      if (mountedRef.current) applyStatus(next);
    } catch (err) {
      if (mountedRef.current) {
        if (prev) setStatus(prev);
        setError(err instanceof Error ? err.message : 'Nie udało się odebrać kontroli.');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  if (!status) return null;
  const request = status.desktopControlRequest;
  const control = status.desktopControl;
  const waiting = Boolean(request);
  const deferredCollapsed = Boolean(request?.deferred && reopenDeferredRequest !== request.id);
  const aiControl = control?.state === 'AI_CONTROL' || control?.state === 'RELEASING';
  const userControl = control?.state === 'USER_CONTROL';
  if (!waiting && !aiControl && (!userControl || dismissedControlNotice)) return null;

  const image = status.latestScreenshot;
  const imageAvailable = Boolean(image?.dataUrl);
  const operation = request?.operationSummary ?? status.currentOperation ?? 'Akcja GUI';
  const taskId = request?.taskId ?? status.currentTaskId ?? control?.taskId;
  const windowName = request?.windowName ?? status.activeWindow ?? image?.activeWindow ?? control?.expectedWindow ?? 'niedostępne';

  return (
    <section aria-live="polite" className={`fixed bottom-4 right-4 z-[80] w-[min(460px,calc(100vw-2rem))] overflow-hidden rounded-2xl border shadow-2xl backdrop-blur-xl ${
      waiting ? 'border-amber-400/40 bg-[var(--nx-surface)]/95 shadow-amber-950/20' : userControl ? 'border-emerald-400/35 bg-[var(--nx-surface)]/95' : 'border-cyan-400/40 bg-[var(--nx-surface)]/95 shadow-cyan-950/20'
    }`}>
      <div className="flex items-start gap-3 p-4">
        <div className={`mt-0.5 rounded-xl p-2 ${waiting ? 'bg-amber-400/15 text-amber-300' : userControl ? 'bg-emerald-400/15 text-emerald-300' : 'bg-cyan-400/15 text-cyan-300'}`}>
          {waiting ? <LockKeyhole size={18} /> : userControl ? <ShieldAlert size={18} /> : <MousePointer2 size={18} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[12px] font-bold tracking-wide text-[var(--nx-text)]">
              {waiting
                ? request?.deferred
                  ? 'PROŚBA O KONTROLĘ ODŁOŻONA'
                  : request?.scope === 'task'
                    ? 'NEXUS PROSI O KONTROLĘ NA CZAS ZADANIA'
                    : 'NEXUS PROSI O KONTROLĘ'
                : userControl
                  ? 'USER_CONTROL'
                  : control?.state === 'RELEASING'
                    ? 'ODDAWANIE KONTROLI'
                    : 'NEXUS AI CONTROL'}
            </p>
            {userControl && <button type="button" aria-label="Ukryj komunikat o odzyskaniu kontroli" onClick={() => setDismissedControlNotice(true)} className="rounded p-1 text-[var(--nx-text-muted)] hover:bg-white/10"><X size={14} /></button>}
          </div>
          <p className="mt-1 text-[13px] font-semibold text-[var(--nx-text)]">{operation}</p>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--nx-text-secondary)]">
            {waiting
              ? request?.deferred
                ? `Prośba dla zadania ${request.taskId} nadal oczekuje. Nie wykonano żadnej akcji GUI.`
                : request?.scope === 'task'
                  ? `${request?.agentName ?? 'NEXUS'} prosi o jednorazową zgodę na kontrolę pulpitu na czas tego zadania. Możesz ją odebrać w dowolnym momencie.`
                  : `${request?.agentName ?? 'NEXUS'} prosi o zgodę na jedną akcję. Szacowany czas: krótka czynność.`
              : userControl
                ? 'NEXUS nie rozpocznie kolejnej akcji GUI bez nowej zgody.'
                : control?.scope === 'task'
                  ? 'NEXUS kontroluje pulpit na czas bieżącego zadania. Zostanie zwolniony automatycznie po zakończeniu.'
                  : 'NEXUS ma czasową zgodę na tę jedną akcję. Każda następna wymaga nowej prośby.'}
          </p>
          {!waiting && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-[var(--nx-text-muted)]">
            <span>Zadanie: <strong className="text-[var(--nx-text-secondary)]">{taskId ?? '—'}</strong></span>
            <span>Okno: <strong className="text-[var(--nx-text-secondary)]">{windowName}</strong></span>
            <span>Lease: <strong className="text-[var(--nx-text-secondary)]">{control?.owner === 'AI' ? 'aktywny' : 'zwolniony'}</strong></span>
            <span>Skrót: <strong className="text-[var(--nx-text-secondary)]">Ctrl+Shift+F11</strong> (Windows może go zarezerwować)</span>
          </div>}
          {waiting && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-[var(--nx-text-muted)]">
            <span>Zadanie: <strong className="text-[var(--nx-text-secondary)]">{taskId ?? '—'}</strong></span>
            <span>Aktywne okno: <strong className="text-[var(--nx-text-secondary)]">{windowName}</strong></span>
            <span>Lease: <strong className="text-[var(--nx-text-secondary)]">zwolniony do czasu zgody</strong></span>
          </div>}
          {control?.inFlightMayContinue && <p className="mt-2 rounded-lg bg-amber-400/10 px-2.5 py-2 text-[10.5px] text-amber-200">Nowe akcje są zablokowane. desk-mcp nie potwierdził przerwania już przyjętej operacji.</p>}
          {waiting && deferredCollapsed ? <button type="button" onClick={() => setReopenDeferredRequest(request!.id)} className="mt-3 rounded-lg border border-amber-400/30 px-3 py-2 text-[11px] font-semibold text-amber-200">Otwórz prośbę</button> : waiting ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => void decide(request!.id, 'approve')} className="rounded-lg bg-emerald-500 px-3 py-2 text-[11px] font-bold text-slate-950 disabled:opacity-50">Przekaż kontrolę</button>
              <button type="button" disabled={busy} onClick={() => void decide(request!.id, 'later')} className="rounded-lg border border-[var(--nx-border)] px-3 py-2 text-[11px] font-semibold text-[var(--nx-text-secondary)] disabled:opacity-50">Nie teraz</button>
              <button type="button" disabled={busy} onClick={() => void decide(request!.id, 'deny')} className="rounded-lg border border-rose-400/30 px-3 py-2 text-[11px] font-semibold text-rose-300 disabled:opacity-50">Odmów</button>
            </div>
          ) : !userControl && <button type="button" disabled={busy} onClick={() => void reclaim()} className="mt-3 rounded-lg bg-rose-500 px-3 py-2 text-[11px] font-extrabold tracking-wide text-white disabled:opacity-50">ODZYSKAJ KONTROLĘ</button>}
          {error && <p role="alert" className="mt-2 text-[11px] text-rose-300">{error}</p>}
        </div>
      </div>
      <div className="border-t border-[var(--nx-border)] px-3 py-2">
        <NexusLiveModeBar
          mode={activeMode}
          onModeChange={(next) => setActiveMode(next)}
          snapshot={liveSnapshot}
          busy={busy}
          onStartLive={() => {
            setError(null);
            void startLiveSession()
              .then((snap) => { setLiveSnapshot(snap); setActiveMode('NEXUS_LIVE'); })
              .catch((err) => { if (mountedRef.current) setError(err instanceof Error ? err.message : 'Nie udało się uruchomić sesji NEXUS LIVE.'); });
          }}
          onStopLive={() => {
            setError(null);
            void stopLiveSession('mode_bar_stop')
              .then((snap) => { setLiveSnapshot(snap); setActiveMode('COMPUTER_USE'); })
              .catch((err) => { if (mountedRef.current) setError(err instanceof Error ? err.message : 'Nie udało się zatrzymać sesji NEXUS LIVE.'); });
          }}
          onReclaimControl={() => void reclaim()}
        />
      </div>
      <div className="border-t border-[var(--nx-border)] px-4 py-2 text-[10px] text-[var(--nx-text-muted)]">
        {imageAvailable ? <>
          <img src={image!.dataUrl} alt={`Real desktop screenshot captured at ${new Date(image!.capturedAt).toLocaleTimeString()}`} className="mt-1 max-h-32 w-full rounded-lg border border-[var(--nx-border)] object-contain" />
          <span className="mt-1 block">Rzeczywisty podgląd ekranu z {new Date(image!.capturedAt).toLocaleTimeString()} · overlay pokazuje rzeczywistą pozycję kursora AI.</span>
        </> : <span>Podgląd ekranu niedostępny · overlay pokazuje rzeczywistą pozycję kursora AI.</span>}
      </div>
    </section>
  );
}
