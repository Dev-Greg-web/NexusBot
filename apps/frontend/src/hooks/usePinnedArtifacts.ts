import { useCallback, useEffect, useState } from 'react';

export interface PinnedArtifact {
  id: string;
  title: string;
  kind: string;
  path?: string;
  previewText?: string;
  source: 'vault' | 'workflow' | 'chat';
}

const STORAGE_KEY = 'nexus.pinnedArtifacts';
const EVENT_NAME = 'nexus:pinned-artifacts-changed';

function readPinnedArtifacts(): PinnedArtifact[] {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PinnedArtifact[]) : [];
  } catch {
    return [];
  }
}

function writePinnedArtifacts(items: PinnedArtifact[]): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent(EVENT_NAME));
  } catch {
    // ignore storage errors
  }
}

export function pinArtifactToChat(item: PinnedArtifact): void {
  const safePreview = item.previewText ? item.previewText.slice(0, 600) : undefined;
  const current = readPinnedArtifacts().filter((x) => x.id !== item.id);
  writePinnedArtifacts([...current, { ...item, previewText: safePreview }].slice(-8));
}

export function unpinArtifactFromChat(id: string): void {
  writePinnedArtifacts(readPinnedArtifacts().filter((x) => x.id !== id));
}

export function formatPinnedArtifactsContext(items: PinnedArtifact[]): string {
  if (!items.length) return '';
  const lines = items.map((a) => {
    const parts = [`- ${a.title} (${a.kind}, ${a.source})`];
    if (a.path) parts.push(`  ścieżka: ${a.path}`);
    if (a.previewText) parts.push(`  skrót: ${a.previewText.replace(/\s+/g, ' ').slice(0, 600)}`);
    return parts.join('\n');
  });
  return `[Przypięte artefakty:\n${lines.join('\n')}]`;
}

export function usePinnedArtifacts() {
  const [items, setItems] = useState<PinnedArtifact[]>(() => readPinnedArtifacts());

  useEffect(() => {
    const sync = () => setItems(readPinnedArtifacts());
    window.addEventListener(EVENT_NAME, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT_NAME, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const pin = useCallback((item: PinnedArtifact) => pinArtifactToChat(item), []);
  const unpin = useCallback((id: string) => unpinArtifactFromChat(id), []);
  const clear = useCallback(() => writePinnedArtifacts([]), []);

  return { items, pin, unpin, clear };
}
