import { useEffect, useState } from 'react';
import { Copy, KeyRound, Send, Shield, Smartphone } from 'lucide-react';
import {
  createTelegramPairingCodeApi,
  fetchTelegramStatusApi,
  saveTelegramConfigApi,
  sendTelegramTestApi,
  type TelegramStatus,
} from '../../utils/telegramApi';
import { formatUserFriendlyError } from '../../utils/userFriendlyError';

export function TelegramIntegrationCard() {
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [botToken, setBotToken] = useState('');
  const [botUsername, setBotUsername] = useState('');
  const [allowedChatId, setAllowedChatId] = useState('');
  const [pairing, setPairing] = useState<{ code: string; expiresAt: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const s = await fetchTelegramStatusApi();
      setStatus(s);
      setBotUsername(s.botUsername || '');
      setAllowedChatId(s.allowedChatId || '');
    } catch {
      // ignore initial load error
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSave = async () => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      const next = await saveTelegramConfigApi({
        ...(botToken.trim() ? { botToken: botToken.trim() } : {}),
        botUsername: botUsername.trim() || null,
        allowedChatId: allowedChatId.trim() || null,
        enabled: status?.enabled ?? true,
        notifyBriefings: status?.notifyBriefings ?? true,
        notifyApprovals: status?.notifyApprovals ?? true,
      });
      setStatus(next);
      setBotToken('');
      setMsg('Zapisano konfigurację Telegram w zaszyfrowanym sejfie.');
    } catch (e) {
      setErr(formatUserFriendlyError(e instanceof Error ? e.message : 'Błąd zapisu.'));
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (field: 'enabled' | 'notifyBriefings' | 'notifyApprovals') => {
    if (!status) return;
    setErr(null);
    try {
      const next = await saveTelegramConfigApi({ [field]: !status[field] });
      setStatus(next);
    } catch (e) {
      setErr(formatUserFriendlyError(e instanceof Error ? e.message : 'Błąd przełączania.'));
    }
  };

  const handlePair = async () => {
    setErr(null); setMsg(null);
    try {
      const res = await createTelegramPairingCodeApi();
      setPairing(res);
      setMsg('Wygenerowano jednorazowy kod parowania ważny 10 min.');
    } catch (e) {
      setErr(formatUserFriendlyError(e instanceof Error ? e.message : 'Błąd parowania.'));
    }
  };

  const handleTest = async () => {
    setBusy(true); setErr(null); setMsg(null);
    try {
      await sendTelegramTestApi();
      setMsg('Wysłano wiadomość testową na Telegram!');
    } catch (e) {
      setErr(formatUserFriendlyError(e instanceof Error ? e.message : 'Błąd wysyłki testu.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#141417] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Smartphone className="h-4 w-4 text-sky-400" />
          <span className="text-[13.5px] font-semibold text-zinc-100">Telegram Bot (Powiadomienia i Czat z telefonu)</span>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            status?.enabled && status?.configured && status?.allowedChatId
              ? 'bg-emerald-500/20 text-emerald-300'
              : 'bg-white/[0.08] text-zinc-400'
          }`}>
            {status?.enabled && status?.configured && status?.allowedChatId
              ? `Aktywny (…${status.last4 ?? '****'})`
              : status?.configured ? `Token zapisany (…${status.last4 ?? '****'})` : 'Nieskonfigurowany'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => void handleToggle('enabled')}
          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
            status?.enabled ? 'bg-emerald-600 text-white' : 'border border-white/10 bg-[#0B1120] text-zinc-300'
          }`}
        >
          {status?.enabled ? 'Włączony' : 'Wyłączony'}
        </button>
      </div>

      <p className="flex items-center gap-1.5 text-[11px] text-zinc-400">
        <Shield className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
        Twarda autoryzacja `allowedChatId`: wiadomości i kliknięcia od innych kont są natychmiast odrzucane.
      </p>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <input
          type="password"
          value={botToken}
          onChange={(e) => setBotToken(e.target.value)}
          placeholder={status?.configured ? `Nowy Bot Token (obecny …${status.last4})` : 'Bot Token z @BotFather'}
          className="rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1.5 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]"
        />
        <input
          type="text"
          value={botUsername}
          onChange={(e) => setBotUsername(e.target.value)}
          placeholder="Nazwa bota (np. moj_nexus_bot)"
          className="rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1.5 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]"
        />
        <input
          type="text"
          value={allowedChatId}
          onChange={(e) => setAllowedChatId(e.target.value)}
          placeholder="allowedChatId (lub użyj parowania)"
          className="rounded-lg border border-white/10 bg-[#0B1120] px-2.5 py-1.5 text-[12px] text-zinc-100 outline-none focus:border-[#2563EB]"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-zinc-300">
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={status?.notifyBriefings ?? true} onChange={() => void handleToggle('notifyBriefings')} />
          Poranne briefingi Pulse
        </label>
        <label className="inline-flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={status?.notifyApprovals ?? true} onChange={() => void handleToggle('notifyApprovals')} />
          Prośby o zatwierdzenie (przyciski Tak/Nie)
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void handleSave()} className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2563EB] px-3 text-[12px] font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50 cursor-pointer">
          Zapisz w sejfie
        </button>
        <button type="button" onClick={() => void handlePair()} className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-[#0B1120] px-3 text-[12px] text-zinc-200 hover:border-white/25 cursor-pointer">
          <KeyRound className="h-3.5 w-3.5" /> Kod parowania
        </button>
        <button type="button" disabled={busy} onClick={() => void handleTest()} className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 text-[12px] text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer">
          <Send className="h-3.5 w-3.5" /> Wyślij test
        </button>
      </div>

      {pairing && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[12px] text-sky-200">
          <span>Wyślij do bota: <code className="rounded bg-black/40 px-2 py-0.5 font-mono font-bold text-white">/start {pairing.code}</code></span>
          <button type="button" onClick={() => void navigator.clipboard.writeText(`/start ${pairing.code}`)} className="inline-flex items-center gap-1 rounded border border-white/15 px-2 py-0.5 text-[11px] hover:bg-white/10 cursor-pointer">
            <Copy className="h-3 w-3" /> Kopiuj
          </button>
        </div>
      )}
      {err && <div className="text-[11.5px] text-rose-300">{err}</div>}
      {msg && <div className="text-[11.5px] text-emerald-300">{msg}</div>}
    </div>
  );
}
