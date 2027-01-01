import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchAppVersionInfo, type AppVersionInfo } from '../../utils/appVersionApi';
import {
  getNexusUpdaterBridge,
  LAST_SEEN_VERSION_KEY,
  normalizeUpdaterState,
  normalizeVersion,
  subscribeUpdaterBridge,
  type NormalizedUpdaterState,
  type WhatsNewMode,
} from './updaterTypes';

export interface AppUpdaterController {
  updaterState: NormalizedUpdaterState;
  appInfo: AppVersionInfo | null;
  currentVersion: string | null;
  modeLabel: 'Desktop .exe' | 'Cloud' | 'Demo' | 'Dev';
  isSupported: boolean;
  bannerDismissed: boolean;
  dismissBanner: () => void;
  checkForUpdates: () => Promise<void>;
  downloadUpdate: () => Promise<void>;
  installUpdate: () => Promise<void>;
  whatsNewOpen: boolean;
  whatsNewMode: WhatsNewMode;
  openWhatsNew: (mode: WhatsNewMode) => void;
  closeWhatsNew: () => void;
}

const DEFAULT_STATE: NormalizedUpdaterState = {
  supported: false,
  currentVersion: null,
  status: 'idle',
  availableVersion: null,
  releaseName: null,
  releaseNotes: null,
  downloadPercent: 0,
  bytesPerSecond: 0,
  transferred: 0,
  total: 0,
  manual: false,
  error: null,
};

function safeReadLastSeen(): string | null {
  try {
    return normalizeVersion(window.localStorage.getItem(LAST_SEEN_VERSION_KEY));
  } catch {
    return null;
  }
}

function safeWriteLastSeen(version: string): void {
  try {
    window.localStorage.setItem(LAST_SEEN_VERSION_KEY, version);
  } catch {
    // Ignore storage errors (private mode / quota)
  }
}

export function useAppUpdater(authReady = true): AppUpdaterController {
  const [updaterState, setUpdaterState] = useState<NormalizedUpdaterState>(DEFAULT_STATE);
  const [appInfo, setAppInfo] = useState<AppVersionInfo | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [whatsNewMode, setWhatsNewMode] = useState<WhatsNewMode>('current');
  const checkedPostUpdateRef = useRef(false);

  const bridge = useMemo(() => getNexusUpdaterBridge(), []);

  useEffect(() => {
    let active = true;
    if (authReady) {
      void fetchAppVersionInfo()
        .then((info) => {
          if (active) setAppInfo(info);
        })
        .catch(() => {
          // Offline / unauthenticated — safe fallback
        });
    }

    if (!bridge) return () => { active = false; };

    void bridge
      .getState()
      .then((raw) => {
        if (!active) return;
        setUpdaterState(normalizeUpdaterState(raw));
      })
      .catch(() => {});

    const unsub = subscribeUpdaterBridge(bridge, (raw) => {
      if (!active) return;
      const next = normalizeUpdaterState(raw);
      setUpdaterState(next);
      if (
        next.status === 'available' ||
        next.status === 'downloading' ||
        next.status === 'downloaded' ||
        next.manual
      ) {
        setBannerDismissed(false);
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, [bridge, authReady]);

  const currentVersion = updaterState.currentVersion ?? normalizeVersion(appInfo?.version) ?? null;

  useEffect(() => {
    if (!currentVersion || checkedPostUpdateRef.current) return;
    checkedPostUpdateRef.current = true;
    const lastSeen = safeReadLastSeen();
    if (!lastSeen) {
      safeWriteLastSeen(currentVersion);
      return;
    }
    if (lastSeen !== currentVersion) {
      setWhatsNewMode('post-update');
      setWhatsNewOpen(true);
    }
  }, [currentVersion]);

  const modeLabel: AppUpdaterController['modeLabel'] = updaterState.supported
    ? 'Desktop .exe'
    : appInfo?.mode === 'cloud'
      ? 'Cloud'
      : appInfo?.mode === 'demo'
        ? 'Demo'
        : 'Dev';

  const checkForUpdates = useCallback(async () => {
    if (!bridge) return;
    setBannerDismissed(false);
    try {
      const next = await bridge.check();
      setUpdaterState(normalizeUpdaterState(next));
    } catch (err) {
      setUpdaterState((prev) => ({
        ...prev,
        status: 'error',
        manual: true,
        error: err instanceof Error ? err.message : 'Nie udało się sprawdzić aktualizacji.',
      }));
    }
  }, [bridge]);

  const downloadUpdate = useCallback(async () => {
    if (!bridge) return;
    setBannerDismissed(false);
    try {
      const next = await bridge.download();
      setUpdaterState(normalizeUpdaterState(next));
    } catch (err) {
      setUpdaterState((prev) => ({
        ...prev,
        status: 'error',
        error: err instanceof Error ? err.message : 'Nie udało się pobrać aktualizacji.',
      }));
    }
  }, [bridge]);

  const installUpdate = useCallback(async () => {
    if (!bridge) return;
    await bridge.install();
  }, [bridge]);

  const openWhatsNew = useCallback((mode: WhatsNewMode) => {
    setWhatsNewMode(mode);
    setWhatsNewOpen(true);
  }, []);

  const closeWhatsNew = useCallback(() => {
    if (currentVersion) {
      safeWriteLastSeen(currentVersion);
    }
    setWhatsNewOpen(false);
  }, [currentVersion]);

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
  }, []);

  return {
    updaterState,
    appInfo,
    currentVersion,
    modeLabel,
    isSupported: Boolean(bridge && updaterState.supported),
    bannerDismissed,
    dismissBanner,
    checkForUpdates,
    downloadUpdate,
    installUpdate,
    whatsNewOpen,
    whatsNewMode,
    openWhatsNew,
    closeWhatsNew,
  };
}
