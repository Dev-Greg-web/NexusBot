import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../utils/apiClient.ts';

export interface NotebookOption {
  id: string;
  title: string;
  subtitle?: string;
}

export interface SourceOption {
  id: string;
  title: string;
  type?: string;
}

export interface VaultFileOption {
  id: string;
  filename: string;
  path: string;
  mimeType: string;
  kind: string;
}

export function useWorkflowMcpOptions(opts: {
  needsNotebooks: boolean;
  needsSources: boolean;
  needsVaultFiles: boolean;
  notebookId?: string;
}) {
  const [notebooks, setNotebooks] = useState<NotebookOption[]>([]);
  const [sources, setSources] = useState<SourceOption[]>([]);
  const [vaultFiles, setVaultFiles] = useState<VaultFileOption[]>([]);
  const [loadingNotebooks, setLoadingNotebooks] = useState(false);

  const loadNotebooks = useCallback(async (refresh = false) => {
    setLoadingNotebooks(true);
    try {
      const qs = refresh ? '?kind=notebooks&refresh=1' : '?kind=notebooks';
      const res = await apiFetch(`/api/workflows/mcp-options${qs}`);
      if (res.ok) {
        const data = (await res.json()) as { items?: NotebookOption[] };
        setNotebooks(Array.isArray(data.items) ? data.items : []);
      }
    } catch {
      // Backend or connector offline
    } finally {
      setLoadingNotebooks(false);
    }
  }, []);

  useEffect(() => {
    if (opts.needsNotebooks) void loadNotebooks(false);
  }, [opts.needsNotebooks, loadNotebooks]);

  useEffect(() => {
    if (!opts.needsSources || !opts.notebookId || opts.notebookId.includes('{{')) {
      setSources([]);
      return;
    }
    let alive = true;
    apiFetch(`/api/workflows/mcp-options?kind=sources&notebookId=${encodeURIComponent(opts.notebookId)}`)
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((data: { items?: SourceOption[] }) => {
        if (alive) setSources(Array.isArray(data.items) ? data.items : []);
      })
      .catch(() => { if (alive) setSources([]); });
    return () => { alive = false; };
  }, [opts.needsSources, opts.notebookId]);

  useEffect(() => {
    if (!opts.needsVaultFiles) return;
    let alive = true;
    apiFetch('/api/workflows/mcp-options?kind=vault_files')
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((data: { items?: VaultFileOption[] }) => {
        if (alive) setVaultFiles(Array.isArray(data.items) ? data.items : []);
      })
      .catch(() => { if (alive) setVaultFiles([]); });
    return () => { alive = false; };
  }, [opts.needsVaultFiles]);

  return {
    notebooks,
    sources,
    vaultFiles,
    loadingNotebooks,
    refreshNotebooks: () => void loadNotebooks(true),
  };
}
