import path from 'node:path';
import { clickGeminiTaskMode, waitForGeminiEditor, type GeminiCdpLike } from './geminiCdpActions.ts';
import { getActiveGeminiUrl } from './geminiCdpReader.ts';

const GEMINI_APP_URL = 'https://gemini.google.com/app';

export interface OpenNewChatResult {
  ok: boolean;
  url?: string;
  method: 'sidebar_button' | 'navigate_fallback';
  reason?: string;
}

export interface TaskModeDetectResult {
  ok: boolean;
  found: boolean;
  mode: 'split_toggle' | 'unified';
  reason?: string;
}

export interface AttachFileResult {
  ok: boolean;
  attached: boolean;
  reason?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function openNewGeminiChat(
  chrome: GeminiCdpLike,
  targetId: string,
  previousUrl?: string,
  editorWaitTimeoutMs = 10_000,
): Promise<OpenNewChatResult> {
  const port = chrome.getStatus().port;
  let method: OpenNewChatResult['method'] = 'sidebar_button';
  try {
    const clicked = await chrome.cdp.evaluate<{ clicked?: boolean }>(
      port,
      targetId,
      `(() => {
        const els = Array.from(document.querySelectorAll('a, button, [role="button"]'));
        const btn = els.find((el) => {
          const text = (el.textContent || '').trim();
          const aria = (el.getAttribute('aria-label') || '').trim();
          return /^(new chat|nowy czat)$/i.test(text) || /\\b(new chat|nowy czat)\\b/i.test(aria);
        });
        if (!btn) return { clicked: false };
        if (typeof btn.click === 'function') btn.click();
        return { clicked: true };
      })()`,
      6_000,
    ).catch(() => ({ clicked: false }));

    if (clicked?.clicked) {
      await sleep(500);
    } else {
      method = 'navigate_fallback';
      if (chrome.cdp.send) {
        await chrome.cdp.send(port, targetId, 'Page.navigate', { url: GEMINI_APP_URL }, 10_000);
      } else {
        await chrome.cdp.evaluate(port, targetId, `location.href = ${JSON.stringify(GEMINI_APP_URL)}`, 6_000);
      }
      await sleep(800);
    }

    await waitForGeminiEditor(chrome, targetId, editorWaitTimeoutMs);
    const url = await getActiveGeminiUrl(chrome, targetId);
    if (previousUrl && url && url === previousUrl && method === 'sidebar_button' && chrome.cdp.send) {
      method = 'navigate_fallback';
      await chrome.cdp.send(port, targetId, 'Page.navigate', { url: GEMINI_APP_URL }, 10_000);
      await waitForGeminiEditor(chrome, targetId, editorWaitTimeoutMs);
      const retryUrl = await getActiveGeminiUrl(chrome, targetId);
      return { ok: true, url: retryUrl, method };
    }
    return { ok: true, url, method };
  } catch (err) {
    return { ok: false, method, reason: err instanceof Error ? err.message : String(err) };
  }
}

export async function detectAndSelectTaskModeIfPresent(
  chrome: GeminiCdpLike,
  targetId: string,
): Promise<TaskModeDetectResult> {
  const res = await clickGeminiTaskMode(chrome, targetId);
  return {
    ok: res.ok,
    found: res.found,
    mode: res.found ? 'split_toggle' : 'unified',
    reason: res.reason,
  };
}

export async function attachFileToGeminiComposer(
  chrome: GeminiCdpLike,
  targetId: string,
  absMusicPath: string,
  timeoutMs = 12_000,
): Promise<AttachFileResult> {
  const port = chrome.getStatus().port;
  const send = chrome.cdp.send?.bind(chrome.cdp);
  if (!send) return { ok: false, attached: false, reason: 'cdp_send_unavailable' };
  const fileName = path.basename(absMusicPath);
  let interceptEnabled = false;

  try {
    await send(port, targetId, 'Page.setInterceptFileChooserDialog', { enabled: true }, 5_000).catch(() => {});
    interceptEnabled = true;

    // 1. Click "+" ("Upload & tools") button in composer
    await chrome.cdp.evaluate<{ clicked?: boolean }>(
      port,
      targetId,
      `(() => {
        const direct = document.querySelector('button[aria-label="Upload & tools"]');
        if (direct && typeof direct.click === 'function') { direct.click(); return { clicked: true }; }
        const btns = Array.from(document.querySelectorAll('button, [role="button"]'));
        const plus = btns.find((el) => {
          const aria = (el.getAttribute('aria-label') || '').trim();
          const txt = (el.textContent || '').trim();
          const mat = el.querySelector('mat-icon')?.textContent?.trim() || '';
          return /upload|attach|dodaj|załącz|open upload|przesyłania/i.test(aria) || txt === '+' || mat === 'add';
        });
        if (!plus) return { clicked: false };
        if (typeof plus.click === 'function') plus.click();
        return { clicked: true };
      })()`,
      5_000,
    ).catch(() => ({ clicked: false }));
    await sleep(350);

    // 2. Click "Files" / "Pliki" item in dropdown menu (live DOM uses <gem-menu-item role="menuitem">)
    await chrome.cdp.evaluate<{ clicked?: boolean }>(
      port,
      targetId,
      `(() => {
        const items = Array.from(document.querySelectorAll('gem-menu-item, [role="menuitem"], button'));
        const filesItem = items.find((el) => {
          const text = (el.textContent || '').trim();
          const aria = (el.getAttribute('aria-label') || '').trim();
          return /^(files|pliki|upload files|prześlij pliki)$/i.test(text) || /^(files|pliki)\b/i.test(aria);
        });
        if (!filesItem) return { clicked: false };
        if (typeof filesItem.click === 'function') filesItem.click();
        return { clicked: true };
      })()`,
      5_000,
    ).catch(() => ({ clicked: false }));

    // 3. Locate input[type="file"] via DOM domain (querySelectorAll -> querySelector fallback) and attach file
    const doc = (await send(port, targetId, 'DOM.getDocument', { depth: 1 }, 6_000)) as { root?: { nodeId?: number } };
    const rootNodeId = doc?.root?.nodeId;
    if (!rootNodeId) return { ok: false, attached: false, reason: 'dom_root_missing' };

    const all = (await send(
      port,
      targetId,
      'DOM.querySelectorAll',
      { nodeId: rootNodeId, selector: 'input[type="file"]' },
      6_000,
    ).catch(() => null)) as { nodeIds?: number[] } | null;
    let nodeId = all?.nodeIds?.[all.nodeIds.length - 1];
    if (!nodeId) {
      const q = (await send(
        port,
        targetId,
        'DOM.querySelector',
        { nodeId: rootNodeId, selector: 'input[type="file"]' },
        6_000,
      )) as { nodeId?: number };
      nodeId = q?.nodeId;
    }
    if (!nodeId) return { ok: false, attached: false, reason: 'file_input_not_found' };

    await send(port, targetId, 'DOM.setFileInputFiles', { nodeId, files: [absMusicPath] }, 8_000);

    // 4. Wait until filename / attachment stem chip appears in composer (Gemini splits "MP3" and stem!)
    const deadline = Date.now() + timeoutMs;
    const escapedName = JSON.stringify(fileName.toLowerCase());
    const stem = path.basename(fileName, path.extname(fileName)).toLowerCase();
    const escapedStem = JSON.stringify(stem);
    while (Date.now() < deadline) {
      const check = await chrome.cdp.evaluate<{ visible?: boolean }>(
        port,
        targetId,
        `(() => {
          const name = ${escapedName};
          const stem = ${escapedStem};
          const bodyText = (document.body?.innerText || '').toLowerCase();
          if (bodyText.includes(name)) return { visible: true };
          const chips = Array.from(document.querySelectorAll('gem-attachment, uploader-file-preview, .file-preview-chip, [data-test-id*="file"], .attachment-chip'));
          return { visible: chips.some((c) => (c.textContent || '').toLowerCase().includes(stem)) };
        })()`,
        4_000,
      ).catch(() => ({ visible: false }));
      if (check?.visible) return { ok: true, attached: true };
      await sleep(300);
    }

    return { ok: false, attached: false, reason: 'attachment_chip_timeout' };
  } catch (err) {
    return { ok: false, attached: false, reason: err instanceof Error ? err.message : String(err) };
  } finally {
    if (interceptEnabled) {
      await send(port, targetId, 'Page.setInterceptFileChooserDialog', { enabled: false }, 4_000).catch(() => {});
    }
  }
}
