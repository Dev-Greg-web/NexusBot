import { spawnSync } from 'node:child_process';
import { closeWindowGracefullyFast } from '../desktop/windowsDirectControl.ts';

export interface CloseChromeDeps {
  getConnectedBrowser: () => {
    close?: () => Promise<void>;
    newBrowserCDPSession?: () => Promise<{ send: (method: string) => Promise<unknown> }>;
  } | null;
  clearCache: () => void;
  resolveEndpoint: (timeoutMs: number) => Promise<string | null>;
  connectOverCdp: (endpoint: string) => Promise<{
    close?: () => Promise<void>;
    newBrowserCDPSession?: () => Promise<{ send: (method: string) => Promise<unknown> }>;
  }>;
  countWindows?: () => number;
  pollIntervalMs?: number;
  maxWaitMs?: number;
}

export function countVisibleChromeWindows(): number {
  if (process.platform !== 'win32') return 0;
  const res = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', '@(Get-Process -Name chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }).Count'],
    { encoding: 'utf8', windowsHide: true, timeout: 4000 },
  );
  const n = Number((res.stdout || '').trim());
  return Number.isFinite(n) ? n : 0;
}

/**
 * Zamyka przeglądarkę Chrome przez CDP Browser.close oraz grzeczny WM_CLOSE,
 * następnie odpytuje zamknięcie co 150 ms aż do 1500 ms.
 */
export async function closeChromeWindowVerifiedHelper(
  deps: CloseChromeDeps,
): Promise<{ ok: boolean; summary: string }> {
  const countWins = deps.countWindows ?? countVisibleChromeWindows;
  const pollMs = deps.pollIntervalMs ?? 150;
  const maxWaitMs = deps.maxWaitMs ?? 1500;
  const initialWindows = countWins();
  let hadCdp = false;

  try {
    const cached = deps.getConnectedBrowser();
    deps.clearCache();
    const targetBrowser = cached ?? await (async () => {
      const ep = await deps.resolveEndpoint(350);
      if (!ep) return null;
      return deps.connectOverCdp(ep);
    })();
    if (targetBrowser) {
      hadCdp = true;
      if (targetBrowser.newBrowserCDPSession) {
        const cdp = await targetBrowser.newBrowserCDPSession();
        await cdp.send('Browser.close').catch(() => {});
      }
      if (targetBrowser.close) await targetBrowser.close().catch(() => {});
    }
  } catch {
    deps.clearCache();
  }

  if (!hadCdp && initialWindows === 0) {
    return { ok: true, summary: 'Gotowe.' };
  }

  // Jeśli zostały widoczne okna Chrome, wyślij grzeczne WM_CLOSE przez Win32
  if (process.platform === 'win32' && countWins() > 0) {
    try {
      closeWindowGracefullyFast('chrome');
    } catch {
      // Ignoruj — zweryfikujemy pętlą poniżej
    }
  }

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() <= deadline) {
    await new Promise((r) => setTimeout(r, pollMs));
    const stillCdp = Boolean(await deps.resolveEndpoint(100));
    const remaining = countWins();
    if (!stillCdp && (remaining === 0 || (hadCdp && remaining < initialWindows))) {
      return { ok: true, summary: 'Gotowe.' };
    }
  }

  return {
    ok: false,
    summary: 'Błąd: okno Chrome nadal jest otwarte — może czekać na potwierdzenie zamknięcia kart.',
  };
}
