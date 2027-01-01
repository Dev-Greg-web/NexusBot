import { useEffect, useState } from 'react';
import { Layers, Save } from 'lucide-react';
import { fetchCompactionSettings, saveCompactionSettings, type CompactionSettings } from '../../utils/compactionApi';

export function ChatCompactionSettingsTab() {
  const [settings, setSettings] = useState<CompactionSettings>({
    autoCompactEnabled: true,
    autoCompactThresholdPct: 75,
    hardTokenLimit: null,
  });
  const [limitDraft, setLimitDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchCompactionSettings()
      .then((res) => {
        if (!active) return;
        setSettings(res);
        setLimitDraft(res.hardTokenLimit ? String(res.hardTokenLimit) : '');
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const persist = async (patch: Partial<CompactionSettings>) => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const next = await saveCompactionSettings(patch);
      setSettings(next);
      setLimitDraft(next.hardTokenLimit ? String(next.hardTokenLimit) : '');
      setStatusMsg('Zapisano ustawienia kontekstu AI.');
    } catch {
      setStatusMsg('Nie udało się zapisać ustawień.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Layers className="h-4 w-4 text-[#60A5FA]" />
        <h3 className="text-[14px] font-semibold text-zinc-100">AI / Czat — Automatyczne kompaktowanie kontekstu</h3>
      </div>

      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-[12px] text-emerald-300">
          {statusMsg}
        </div>
      )}

      <div className="rounded-2xl border border-white/[0.08] bg-[#141417] p-4 space-y-4">
        <label className="flex items-start justify-between gap-3 cursor-pointer">
          <div>
            <p className="text-[13px] font-semibold text-zinc-100">Automatyczne kompaktowanie kontekstu</p>
            <p className="mt-0.5 text-[12px] text-zinc-400">
              Streszcza starsze wiadomości po przekroczeniu progu, zachowując ostatnie 6 wiadomości nietknięte. Pełna historia zostaje w UI.
            </p>
          </div>
          <input
            type="checkbox"
            checked={settings.autoCompactEnabled}
            onChange={(e) => void persist({ autoCompactEnabled: e.target.checked })}
            className="mt-1 h-4 w-4 cursor-pointer accent-[#2563EB]"
          />
        </label>

        <div className="border-t border-white/[0.06] pt-3">
          <p className="text-[12.5px] font-medium text-zinc-200">Próg uruchamiania kompakcji</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {[65, 75, 85].map((pct) => (
              <button
                key={pct}
                type="button"
                disabled={saving}
                onClick={() => void persist({ autoCompactThresholdPct: pct })}
                className={`rounded-xl border px-3.5 py-1.5 font-mono text-[12px] font-semibold transition-colors cursor-pointer ${
                  settings.autoCompactThresholdPct === pct
                    ? 'border-[#2563EB]/60 bg-[#2563EB]/20 text-blue-200'
                    : 'border-white/10 bg-[#0B1120] text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>

        <div className="border-t border-white/[0.06] pt-3">
          <p className="text-[12.5px] font-medium text-zinc-200">Opcjonalny twardy limit tokenów (darmowe modele)</p>
          <p className="mt-0.5 text-[11.5px] text-zinc-400">
            Respektuje automatycznie limity Groq (6 500 TPM) oraz Ollama qwen3:4b (num_ctx: 8 192).
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              type="number"
              min={1024}
              max={128000}
              step={256}
              value={limitDraft}
              onChange={(e) => setLimitDraft(e.target.value)}
              placeholder="Domyślny dla modelu"
              className="h-9 w-48 rounded-lg border border-white/15 bg-[#0B1120] px-3 font-mono text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]"
            />
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                const parsed = limitDraft.trim() ? Number(limitDraft) : null;
                void persist({ hardTokenLimit: parsed && Number.isFinite(parsed) ? parsed : null });
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-[12px] font-semibold text-white hover:bg-[#1D4ED8] cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" /> Zapisz limit
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void persist({ hardTokenLimit: 6500 })}
              className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11.5px] text-zinc-300 hover:bg-white/[0.08] cursor-pointer"
            >
              Groq 6 500
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void persist({ hardTokenLimit: 8192 })}
              className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11.5px] text-zinc-300 hover:bg-white/[0.08] cursor-pointer"
            >
              Ollama 8 192
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
