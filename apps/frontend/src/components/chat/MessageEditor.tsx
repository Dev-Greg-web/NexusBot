import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

interface MessageEditorProps {
  initialText: string;
  onCancel: () => void;
  onSubmit: (newText: string) => void;
}

const MIN_EDITOR_HEIGHT = 110;
const MAX_EDITOR_HEIGHT = 360;

export function MessageEditor({ initialText, onCancel, onSubmit }: MessageEditorProps) {
  const [draft, setDraft] = useState(initialText);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }, []);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const next = Math.min(MAX_EDITOR_HEIGHT, Math.max(MIN_EDITOR_HEIGHT, el.scrollHeight));
    el.style.height = `${next}px`;
  }, [draft]);

  const handleSubmit = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
      return;
    }
    if ((e.key === 'Enter' && (e.ctrlKey || e.metaKey)) || (e.key === 'Enter' && !e.shiftKey)) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div className="w-full max-w-3xl rounded-2xl border border-[var(--nx-border-strong)] bg-[var(--nx-surface)] p-3 shadow-lg shadow-black/20">
      <textarea
        ref={textareaRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={handleKeyDown}
        aria-label="Edytuj wiadomość"
        placeholder="Edytuj treść promptu..."
        className="nx-scroll min-h-[110px] max-h-[360px] w-full resize-none rounded-xl border border-white/10 bg-[var(--nx-bg)] p-3 text-[14px] leading-relaxed text-[var(--nx-text)] placeholder:text-[var(--nx-text-muted)] outline-none focus:border-cyan-400/50"
      />
      <div className="mt-2.5 flex flex-nowrap items-center justify-end gap-2">
        <span className="mr-auto hidden text-[11px] text-[var(--nx-text-muted)] sm:inline">
          Enter / Ctrl+Enter wysyła · Shift+Enter nowa linia · Esc anuluje
        </span>
        <button
          type="button"
          onClick={onCancel}
          className="shrink-0 whitespace-nowrap rounded-lg border border-[var(--nx-border)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--nx-text-secondary)] transition-colors hover:bg-[var(--nx-surface-hover)] hover:text-[var(--nx-text)] cursor-pointer"
        >
          Anuluj
        </button>
        <button
          type="button"
          disabled={!draft.trim()}
          onClick={handleSubmit}
          className="shrink-0 whitespace-nowrap rounded-lg bg-[var(--nx-primary-bg)] px-4 py-1.5 text-[12.5px] font-medium text-[var(--nx-primary-fg)] transition-opacity hover:bg-[var(--nx-primary-hover)] disabled:opacity-40 cursor-pointer"
        >
          Zapisz i wyślij ponownie
        </button>
      </div>
    </div>
  );
}
