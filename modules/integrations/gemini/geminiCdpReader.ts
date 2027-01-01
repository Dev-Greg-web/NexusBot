import type { GeminiCdpLike } from './geminiCdpActions.ts';

export interface GeminiReadResponseResult {
  ok: boolean;
  text: string;
  url?: string;
  reason?: string;
}

const DEFAULT_RESPONSE_TIMEOUT_MS = 120_000;
const DEFAULT_STABLE_MS = 2_500;
const DEFAULT_POLL_MS = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function getActiveGeminiUrl(chrome: GeminiCdpLike, targetId: string): Promise<string | undefined> {
  try {
    const port = chrome.getStatus().port;
    const url = await chrome.cdp.evaluate<string>(port, targetId, 'location.href', 4_000);
    return typeof url === 'string' && url.startsWith('http') ? url : undefined;
  } catch {
    return undefined;
  }
}

export async function waitForGeminiResponseAndRead(
  chrome: GeminiCdpLike,
  targetId: string,
  opts?: { timeoutMs?: number; stableMs?: number; pollMs?: number; minLength?: number },
): Promise<GeminiReadResponseResult> {
  const port = chrome.getStatus().port;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_RESPONSE_TIMEOUT_MS;
  const stableMs = opts?.stableMs ?? DEFAULT_STABLE_MS;
  const pollMs = opts?.pollMs ?? DEFAULT_POLL_MS;
  const minLength = opts?.minLength ?? 100;
  const deadline = Date.now() + timeoutMs;

  const probeExpr = `(() => {
    const stopBtn = document.querySelector(
      'button[aria-label*="Stop" i], button[aria-label*="Zatrzymaj" i], button[aria-label*="Stop response" i], [aria-busy="true"]'
    );
    const isGenerating = Boolean(stopBtn && (typeof stopBtn.offsetParent === 'undefined' || stopBtn.offsetParent !== null));
    const containers = Array.from(document.querySelectorAll(
      'model-response, [data-test-id*="model-response"], .model-response-text, message-content, .response-container-content .markdown'
    ));
    const last = containers.length > 0 ? containers[containers.length - 1] : null;
    const text = last ? ((last.innerText || last.textContent || '').trim()) : '';
    return { generating: isGenerating, text, url: location.href };
  })()`;

  let lastText = '';
  let lastUrl: string | undefined;
  let stableSince: number | null = null;

  while (Date.now() < deadline) {
    try {
      const snap = await chrome.cdp.evaluate<{ generating?: boolean; text?: string; url?: string }>(port, targetId, probeExpr, 5_000);
      const current = (snap?.text ?? '').trim();
      if (snap?.url) lastUrl = snap.url;

      if (!snap?.generating && current.length >= minLength) {
        if (current === lastText) {
          if (stableSince === null) stableSince = Date.now();
          if (Date.now() - stableSince >= stableMs) {
            return { ok: true, text: current, url: lastUrl };
          }
        } else {
          lastText = current;
          stableSince = Date.now();
        }
      } else {
        if (current.length > 0) lastText = current;
        stableSince = null;
      }
    } catch {
      // Tab may be briefly navigating
    }
    await sleep(pollMs);
  }

  return lastText.length > 0
    ? { ok: true, text: lastText, url: lastUrl, reason: 'timeout_returned_partial' }
    : { ok: false, text: '', url: lastUrl, reason: 'response_timeout_or_empty' };
}
