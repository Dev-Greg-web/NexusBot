import { useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';
import { loginCloud } from '../utils/apiClient';

interface CloudLoginScreenProps {
  onSuccess: () => void;
}

export function CloudLoginScreen({ onSuccess }: CloudLoginScreenProps) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = password.trim();
    if (!trimmed) {
      setError('Wpisz hasło administratora.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await loginCloud(trimmed);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się zalogować.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] w-full items-center justify-center bg-[var(--nx-bg)] px-4 pb-[env(safe-area-inset-bottom)] text-[var(--nx-text)]">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-sm rounded-2xl border border-[var(--nx-border-strong)] bg-[var(--nx-surface)] p-6 shadow-xl shadow-black/25"
      >
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--nx-border)] bg-[var(--nx-bg)] text-[var(--nx-accent)]">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-[16px] font-semibold tracking-tight">NEXUS Cloud</h1>
            <p className="text-[12px] text-[var(--nx-text-muted)]">Podaj hasło administratora, aby kontynuować.</p>
          </div>
        </div>

        <label className="mb-1.5 block text-[12px] font-medium text-[var(--nx-text-muted)]" htmlFor="nexus-admin-password">
          Hasło administratora
        </label>
        <input
          id="nexus-admin-password"
          type="password"
          autoFocus
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="NEXUS_ADMIN_PASSWORD"
          className="min-h-[44px] w-full rounded-xl border border-[var(--nx-border-strong)] bg-[var(--nx-bg)] px-3.5 py-2.5 text-base sm:text-[13px] text-[var(--nx-text)] outline-none transition focus:border-[var(--nx-accent)]"
        />

        {error && (
          <p role="alert" className="mt-2.5 text-[12px] text-rose-400">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="mt-4 min-h-[44px] w-full rounded-xl bg-[var(--nx-accent)] px-4 py-2.5 text-[14px] sm:text-[13px] font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? 'Logowanie...' : 'Zaloguj'}
        </button>
      </form>
    </div>
  );
}
