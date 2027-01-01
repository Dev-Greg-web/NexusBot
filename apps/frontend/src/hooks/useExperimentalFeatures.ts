import { useCallback, useEffect, useState } from 'react';

export const EXPERIMENTAL_STORAGE_KEY = 'nexus.showExperimentalBeta';
const EXPERIMENTAL_EVENT = 'nexus:experimental-changed';

export function readExperimentalFeatures(): boolean {
  try {
    return localStorage.getItem(EXPERIMENTAL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setExperimentalFeatures(enabled: boolean): void {
  try {
    localStorage.setItem(EXPERIMENTAL_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    /* ignore storage errors */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EXPERIMENTAL_EVENT, { detail: enabled }));
  }
}

export function useExperimentalFeatures(): [boolean, (enabled: boolean) => void] {
  const [enabled, setEnabled] = useState<boolean>(() => readExperimentalFeatures());

  useEffect(() => {
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      setEnabled(typeof detail === 'boolean' ? detail : readExperimentalFeatures());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === EXPERIMENTAL_STORAGE_KEY) setEnabled(e.newValue === '1');
    };
    window.addEventListener(EXPERIMENTAL_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(EXPERIMENTAL_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const update = useCallback((next: boolean) => {
    setExperimentalFeatures(next);
    setEnabled(next);
  }, []);

  return [enabled, update];
}
