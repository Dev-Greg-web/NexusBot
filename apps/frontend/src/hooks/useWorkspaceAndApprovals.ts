import { useCallback, useEffect, useMemo, useState } from 'react';
import { listApprovals } from '../utils/approvalsApi';
import { subscribeSse } from '../utils/sseClient';
import {
  listWorkspacesApi,
  loadActiveWorkspaceId,
  saveActiveWorkspaceId,
  type WorkspaceItem,
} from '../utils/workspacesApi';

export function useWorkspaceAndApprovals(authReady = true) {
  const [workspaces, setWorkspaces] = useState<WorkspaceItem[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() => loadActiveWorkspaceId());
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [isApprovalsOpen, setIsApprovalsOpen] = useState(false);

  useEffect(() => {
    if (!authReady) return;
    let active = true;
    void listWorkspacesApi()
      .then((list) => {
        if (!active) return;
        setWorkspaces(list);
        if (list.length > 0 && !list.some((w) => w.id === activeWorkspaceId)) {
          const def = list.find((w) => w.isDefault) ?? list[0];
          setActiveWorkspaceId(def.id);
          saveActiveWorkspaceId(def.id);
        }
      })
      .catch(() => {});
    void listApprovals('pending')
      .then((r) => { if (active) setPendingApprovals(r.pendingCount); })
      .catch(() => {});
    const unsub = subscribeSse((data) => {
      if (data.type?.startsWith('approval.')) {
        void listApprovals('pending')
          .then((r) => { if (active) setPendingApprovals(r.pendingCount); })
          .catch(() => {});
      }
    });
    return () => { active = false; unsub(); };
  }, [authReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectWorkspace = useCallback((id: string) => {
    setActiveWorkspaceId(id);
    saveActiveWorkspaceId(id);
  }, []);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces.find((w) => w.isDefault) ?? workspaces[0] ?? null,
    [workspaces, activeWorkspaceId],
  );

  return {
    workspaces,
    setWorkspaces,
    activeWorkspace,
    selectWorkspace,
    pendingApprovals,
    setPendingApprovals,
    isApprovalsOpen,
    setIsApprovalsOpen,
  };
}
