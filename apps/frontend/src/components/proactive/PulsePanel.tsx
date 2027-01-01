import React, { useEffect, useState } from 'react';
import { Activity, Check, Radar, Sparkles, X, Zap } from 'lucide-react';
import {
  acceptPulseProposal, dismissPulseProposal, getPulseSettings,
  listPulseProposals, listPulseSignals, triggerAnalyzeNow,
  triggerHeartbeatNow, updatePulseSettings,
  type ProactiveMode, type ProactiveProposal, type ProactiveSettings, type ProactiveSignal,
} from '../../utils/proactivePulseApi.ts';
import { PriceWatchersSection } from './PriceWatchersSection.tsx';

const MODES: ProactiveMode[] = ['off', 'shadow', 'balanced', 'high'];

export const PulsePanel: React.FC = () => {
  const [settings, setSettings] = useState<ProactiveSettings | null>(null);
  const [proposals, setProposals] = useState<ProactiveProposal[]>([]);
  const [signals, setSignals] = useState<ProactiveSignal[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = () => {
    getPulseSettings().then(setSettings).catch(() => {});
    listPulseProposals().then(setProposals).catch(() => {});
    listPulseSignals().then(setSignals).catch(() => {});
  };

  useEffect(() => { refresh(); }, []);

  const runAnalyze = () => {
    setBusy('analyze');
    triggerAnalyzeNow().then(refresh).finally(() => setBusy(null));
  };
  const runHeartbeat = () => {
    setBusy('heartbeat');
    triggerHeartbeatNow(true).then(refresh).finally(() => setBusy(null));
  };

  return (
    <div className="flex h-full w-full flex-col gap-5 overflow-auto bg-[#0A0A0C] p-6 text-xs text-zinc-100">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
        {/* Top 3 summary cards */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-4">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] text-zinc-400">Aktywny tryb</span>
              <Activity className="h-4 w-4 text-[#3B82F6]" />
            </div>
            <p className="mt-2 text-2xl font-semibold capitalize text-zinc-100">{settings?.mode ?? '—'}</p>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-4">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] text-zinc-400">Propozycje</span>
              <Sparkles className="h-4 w-4 text-amber-300" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-zinc-100">{proposals.length}</p>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-4">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] text-zinc-400">Wykryte sygnały</span>
              <Radar className="h-4 w-4 text-emerald-300" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-zinc-100">{signals.length}</p>
          </div>
        </div>

        {/* Mode bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#141417] p-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 font-medium text-zinc-400">Tryb Pulse:</span>
            {MODES.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => updatePulseSettings({ mode: m }).then(setSettings)}
                className={`rounded-lg px-3 py-1.5 font-medium capitalize transition cursor-pointer ${
                  settings?.mode === m
                    ? 'bg-[#3B82F6] text-white'
                    : 'bg-[#1B1B20] text-zinc-300 hover:bg-white/[0.08]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={runAnalyze}
              className="rounded-lg border border-white/[0.08] bg-[#1B1B20] px-3 py-1.5 font-medium text-zinc-200 hover:bg-white/[0.08] disabled:opacity-50 cursor-pointer"
            >
              {busy === 'analyze' ? 'Analizuję…' : 'Analizuj ostatnią aktywność'}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={runHeartbeat}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-3 py-1.5 font-medium text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
            >
              <Zap className="h-3.5 w-3.5" />
              {busy === 'heartbeat' ? 'Uruchamiam…' : 'Uruchom Heartbeat'}
            </button>
          </div>
        </div>

        {proposals.length === 0 && signals.length === 0 ? (
          <div className="flex flex-col items-center rounded-2xl border border-white/[0.08] bg-[#141417] p-10 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#3B82F6]">
              <Radar className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-sm font-semibold text-zinc-100">Pulse czeka na sygnały z Twojej pracy</h3>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
              Tryb <span className="font-medium text-zinc-200">Shadow</span> obserwuje wzorce w tle bez przerywania, a{' '}
              <span className="font-medium text-zinc-200">Balanced</span> / <span className="font-medium text-zinc-200">High</span>{' '}
              proponują gotowe działania i automatyzacje do zatwierdzenia.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button type="button" onClick={runAnalyze} className="rounded-xl border border-white/[0.1] bg-[#1B1B20] px-4 py-2 font-medium text-zinc-100 hover:bg-white/[0.08] cursor-pointer">
                Analizuj ostatnią aktywność
              </button>
              <button type="button" onClick={runHeartbeat} className="rounded-xl bg-[#3B82F6] px-4 py-2 font-medium text-white hover:bg-blue-500 cursor-pointer">
                Uruchom Heartbeat
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {proposals.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Propozycje ({proposals.length})</h4>
                {proposals.map((p) => (
                  <div key={p.id} className="flex items-start justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#141417] p-4">
                    <div>
                      <p className="font-semibold text-zinc-100">{p.title} <span className="font-normal text-zinc-500">· {p.senderAgentId}</span></p>
                      <p className="mt-1 leading-relaxed text-zinc-400">{p.message}</p>
                    </div>
                    {p.status === 'pending' ? (
                      <div className="flex shrink-0 gap-1.5">
                        <button type="button" onClick={() => acceptPulseProposal(p.id).then(refresh)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-white hover:bg-emerald-500 cursor-pointer">
                          <Check className="h-3 w-3" /> Zatwierdź
                        </button>
                        <button type="button" onClick={() => dismissPulseProposal(p.id).then(refresh)} className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#1B1B20] px-2.5 py-1.5 text-zinc-300 hover:bg-white/[0.08] cursor-pointer">
                          <X className="h-3 w-3" /> Odrzuć
                        </button>
                      </div>
                    ) : (
                      <span className="rounded-md bg-[#1B1B20] px-2 py-0.5 text-[10.5px] text-zinc-400">{p.status}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
            {signals.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Sygnały ({signals.length})</h4>
                {signals.map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#141417] px-4 py-2.5 text-[11.5px]">
                    <span className="text-zinc-200">{s.summary}</span>
                    <span className="shrink-0 rounded-md bg-[#1B1B20] px-2 py-0.5 text-[10.5px] text-zinc-400">
                      {s.kind} · {Math.round(s.confidence * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <PriceWatchersSection />
      </div>
    </div>
  );
};
