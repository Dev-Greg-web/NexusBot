import type { ChromeCdpClient } from '../../browser/chromeCdpClient.ts';

export interface GeminiCdpLike {
  getStatus: () => { port: number };
  cdp: Pick<ChromeCdpClient, 'evaluate'> & Partial<Pick<ChromeCdpClient, 'send'>>;
}
export interface PasteAndSubmitResult { ok: boolean; submitted: boolean; awaitingUser: boolean; reason?: string; }
export interface TaskModeResult { taskModeAvailable: boolean; selected: boolean; reason?: string; }
export interface DeleteChatResult { ok: boolean; deleted: boolean; reason?: string; }
export interface ClickTaskModeResult { ok: boolean; found: boolean; unified?: boolean; reason?: string; }

const EDITOR_SELECTORS = [
  '.ql-editor[contenteditable="true"]',
  'div[contenteditable="true"][role="textbox"]',
  'rich-textarea div[contenteditable="true"]',
  'textarea',
];

const SEND_SELECTORS = [
  'button[aria-label="Send message"]',
  'button[aria-label*="Send" i]',
  'button[aria-label*="Wyślij" i]',
  'button.send-button:not([disabled])',
];

const WAIT_EDITOR_TIMEOUT_MS = 15_000;
const WAIT_POLL_MS = 350;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function reloadGeminiTab(chrome: GeminiCdpLike, targetId: string): Promise<boolean> {
  try {
    const port = chrome.getStatus().port;
    if (chrome.cdp.send) {
      await chrome.cdp.send(port, targetId, 'Page.reload', { ignoreCache: false }, 10_000);
    } else {
      await chrome.cdp.evaluate(port, targetId, 'location.reload()', 6_000);
    }
    await sleep(1_200);
    return true;
  } catch {
    return false;
  }
}

export async function clickGeminiTaskMode(chrome: GeminiCdpLike, targetId: string): Promise<ClickTaskModeResult> {
  try {
    const port = chrome.getStatus().port;
    const expr = `(() => {
      const candidates = Array.from(document.querySelectorAll('button, [role="tab"], [role="option"], [role="menuitem"]'));
      const isVisible = (el) => {
        if (!el || typeof el.getBoundingClientRect !== 'function') return true;
        const r = el.getBoundingClientRect();
        return r.width === 0 && r.height === 0 ? true : r.width > 0 && r.height > 0;
      };
      const btn = candidates.find((el) => {
        const text = (el.textContent || '').trim();
        const aria = (el.getAttribute('aria-label') || '').trim();
        return (/^(task|zadanie)$/i.test(text) || /^\\b(task|zadanie)\\b$/i.test(aria)) && isVisible(el);
      }) || candidates.find((el) => {
        const label = ((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '')).trim();
        return /\\b(task|zadanie)\\b/i.test(label) && !/task\\s*manager/i.test(label);
      });
      if (!btn) return { available: false, selected: false, reason: 'task_mode_not_visible' };
      const pressed = btn.getAttribute('aria-selected') === 'true' || btn.getAttribute('aria-pressed') === 'true';
      if (!pressed && typeof btn.click === 'function') btn.click();
      return { available: true, selected: true };
    })()`;
    const res = await chrome.cdp.evaluate<{ available?: boolean; selected?: boolean; reason?: string }>(port, targetId, expr, 6_000);
    if (res?.available) return { ok: Boolean(res.selected), found: true, unified: false };
    return { ok: true, found: false, unified: true };
  } catch (err) {
    return { ok: true, found: false, unified: true, reason: err instanceof Error ? err.message : String(err) };
  }
}

export async function selectGeminiTaskMode(chrome: GeminiCdpLike, targetId: string): Promise<TaskModeResult> {
  const res = await clickGeminiTaskMode(chrome, targetId);
  return { taskModeAvailable: res.found, selected: res.ok, reason: res.reason };
}

export async function waitForGeminiEditor(
  chrome: GeminiCdpLike,
  targetId: string,
  timeoutMs = WAIT_EDITOR_TIMEOUT_MS,
): Promise<{ found: boolean; selector?: string }> {
  const port = chrome.getStatus().port;
  const deadline = Date.now() + timeoutMs;
  const expr = `(() => {
    const selectors = ${JSON.stringify(EDITOR_SELECTORS)};
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) {
        if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center' });
        if (typeof el.click === 'function') el.click();
        if (typeof el.focus === 'function') el.focus();
        if (el.isContentEditable && typeof window.getSelection === 'function') {
          const selObj = window.getSelection();
          if (selObj) {
            const range = document.createRange();
            range.selectNodeContents(el);
            range.collapse(false);
            selObj.removeAllRanges();
            selObj.addRange(range);
          }
        }
        return { found: true, selector: sel };
      }
    }
    return { found: false };
  })()`;

  while (Date.now() < deadline) {
    try {
      const res = await chrome.cdp.evaluate<{ found?: boolean; selector?: string }>(port, targetId, expr, 4_000);
      if (res?.found) return { found: true, selector: res.selector };
    } catch {
      // Tab may still be navigating or reloading
    }
    await sleep(WAIT_POLL_MS);
  }
  return { found: false };
}

async function readEditorTextLength(chrome: GeminiCdpLike, targetId: string, selector: string): Promise<number> {
  const port = chrome.getStatus().port;
  const checkExpr = `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return { found: false, len: 0 };
    const raw = el.tagName === 'TEXTAREA' ? (el.value || '') : (el.innerText || el.textContent || '');
    return { found: true, len: raw.trim().length };
  })()`;
  const res = await chrome.cdp.evaluate<{ found?: boolean; len?: number }>(port, targetId, checkExpr, 4_000);
  return res?.len ?? 0;
}

async function fallbackInsertIntoEditor(chrome: GeminiCdpLike, targetId: string, selector: string, text: string): Promise<number> {
  const port = chrome.getStatus().port;
  const fallbackExpr = `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return { len: 0 };
    if (typeof el.click === 'function') el.click();
    if (typeof el.focus === 'function') el.focus();
    const textVal = ${JSON.stringify(text)};
    if (el.tagName === 'TEXTAREA') {
      el.value = textVal;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { len: (el.value || '').trim().length };
    }
    try {
      if (typeof document.execCommand === 'function') {
        document.execCommand('insertText', false, textVal);
      }
    } catch {}
    let current = (el.innerText || el.textContent || '').trim();
    if (current.length === 0) {
      el.textContent = textVal;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: textVal }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      current = (el.innerText || el.textContent || '').trim();
    }
    return { len: current.length };
  })()`;
  const res = await chrome.cdp.evaluate<{ len?: number }>(port, targetId, fallbackExpr, 6_000);
  return res?.len ?? 0;
}

export async function pasteAndSubmitGeminiPrompt(
  chrome: GeminiCdpLike,
  targetId: string,
  text: string,
  opts?: { waitTimeoutMs?: number; submitDelayMs?: number; skipSubmit?: boolean; verifyTimeoutMs?: number; maxAttempts?: number },
): Promise<PasteAndSubmitResult> {
  const port = chrome.getStatus().port;
  const waitTimeoutMs = opts?.waitTimeoutMs ?? WAIT_EDITOR_TIMEOUT_MS;
  const submitDelayMs = opts?.submitDelayMs ?? 450;
  const verifyTimeoutMs = opts?.verifyTimeoutMs ?? 8_000;
  const maxAttempts = opts?.maxAttempts ?? 3;
  const minExpectedLen = Math.max(1, Math.floor(text.trim().length * 0.8));

  try {
    const editor = await waitForGeminiEditor(chrome, targetId, waitTimeoutMs);
    if (!editor.found) return { ok: false, submitted: false, awaitingUser: true, reason: 'editor_not_found' };
    const selector = editor.selector ?? EDITOR_SELECTORS[0];

    const clearAndCount = async () => chrome.cdp.evaluate<{ userCount?: number }>(port, targetId, `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (el) {
        el.focus?.();
        if (el.tagName === 'TEXTAREA') { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }
        else { try { document.execCommand('selectAll', false); document.execCommand('delete', false); } catch {} if ((el.innerText || '').trim().length > 0) el.textContent = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }
      }
      return { userCount: document.querySelectorAll('user-query, .user-query-container').length };
    })()`, 4_000).catch(() => ({ userCount: 0 }));

    let insertedLen = 0;
    for (let i = 0; i < maxAttempts && insertedLen < minExpectedLen; i++) {
      await clearAndCount();
      if (chrome.cdp.send) {
        await chrome.cdp.send(port, targetId, 'Input.insertText', { text }, 12_000);
        insertedLen = await readEditorTextLength(chrome, targetId, selector);
      }
      if (insertedLen < minExpectedLen) insertedLen = await fallbackInsertIntoEditor(chrome, targetId, selector, text);
      if (insertedLen < minExpectedLen) await sleep(250 * (i + 1));
    }
    if (insertedLen === 0) return { ok: false, submitted: false, awaitingUser: true, reason: 'editor_empty_after_paste' };
    if (opts?.skipSubmit) return { ok: true, submitted: false, awaitingUser: true, reason: 'skip_submit_attachment_missing' };

    const baseUserCount = (await chrome.cdp.evaluate<number>(port, targetId, `document.querySelectorAll('user-query, .user-query-container').length`, 3_000).catch(() => 0)) ?? 0;
    const clickExpr = `(() => {
      for (const sel of ${JSON.stringify(SEND_SELECTORS)}) {
        const btn = document.querySelector(sel);
        if (btn && !btn.disabled && typeof btn.click === 'function') { btn.click(); return { clicked: true }; }
      }
      const root = document.querySelector('rich-textarea, form, .input-area-container, [class*="input-area"]') || document;
      const btns = Array.from(root.querySelectorAll('button:not([disabled])')).filter((b) => Boolean(b.querySelector('svg, mat-icon')) || /^(↑|➤|send|wyślij)$/i.test((b.textContent || '').trim()));
      if (btns.length > 0) {
        btns.sort((a, c) => (c.getBoundingClientRect().bottom + c.getBoundingClientRect().right) - (a.getBoundingClientRect().bottom + a.getBoundingClientRect().right));
        btns[0].click(); return { clicked: true };
      }
      return { clicked: false };
    })()`;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await sleep(submitDelayMs);
      const clicked = await chrome.cdp.evaluate<{ clicked?: boolean }>(port, targetId, clickExpr, 5_000).catch(() => ({ clicked: false }));
      if (!clicked?.clicked && chrome.cdp.send) {
        await chrome.cdp.send(port, targetId, 'Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, 4_000);
        await chrome.cdp.send(port, targetId, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, 4_000);
      }
      const deadline = Date.now() + Math.min(verifyTimeoutMs, 3_000);
      while (Date.now() < deadline) {
        const check = await chrome.cdp.evaluate<{ len?: number; stop?: boolean; users?: number }>(port, targetId, `(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          const len = el ? (el.tagName === 'TEXTAREA' ? (el.value || '').trim().length : (el.innerText || el.textContent || '').trim().length) : 0;
          const stop = Boolean(document.querySelector('button[aria-label*="Stop" i], button[aria-label*="Zatrzymaj" i]'));
          return { len, stop, users: document.querySelectorAll('user-query, .user-query-container').length };
        })()`, 4_000).catch(() => null);
        if (!check || check.len === 0 || check.stop || (check.users ?? 0) > baseUserCount) {
          return { ok: true, submitted: true, awaitingUser: false };
        }
        await sleep(300);
      }
    }
    return { ok: false, submitted: false, awaitingUser: true, reason: 'submit_not_verified_prompt_still_in_editor' };
  } catch (err) {
    return { ok: false, submitted: false, awaitingUser: true, reason: err instanceof Error ? err.message : String(err) };
  }
}

export async function deleteActiveGeminiChat(chrome: GeminiCdpLike, targetId: string): Promise<DeleteChatResult> {
  const port = chrome.getStatus().port;
  try {
    const openMenu = await chrome.cdp.evaluate<{ clicked?: boolean }>(port, targetId, `(() => {
      const sels = [
        'button[aria-label*="More options" i]', 'button[aria-label*="Conversation options" i]',
        'button[aria-label*="Więcej opcji" i]', 'button[aria-label*="Więcej" i]', 'button[aria-label*="Opcje" i]',
        'button[data-test-id*="conversation-actions" i]', '.conversation-actions-menu-button',
      ];
      for (const s of sels) {
        const b = document.querySelector(s);
        if (b && typeof b.click === 'function') { b.click(); return { clicked: true }; }
      }
      const fallback = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '⋮');
      if (fallback) { fallback.click(); return { clicked: true }; }
      return { clicked: false };
    })()`, 5_000);
    if (!openMenu?.clicked) return { ok: false, deleted: false, reason: 'menu_button_not_found' };
    await sleep(250);
    const clickDel = await chrome.cdp.evaluate<{ clicked?: boolean }>(port, targetId, `(() => {
      const items = Array.from(document.querySelectorAll('[role="menuitem"], button'));
      const del = items.find((el) => /\\b(delete|usuń)\\b/i.test(((el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '')).trim()));
      if (del && typeof del.click === 'function') { del.click(); return { clicked: true }; }
      return { clicked: false };
    })()`, 5_000);
    if (!clickDel?.clicked) return { ok: false, deleted: false, reason: 'delete_item_not_found' };
    await sleep(250);
    const confirmDel = await chrome.cdp.evaluate<{ clicked?: boolean }>(port, targetId, `(() => {
      const btns = Array.from(document.querySelectorAll('[role="dialog"] button, [aria-modal="true"] button'));
      const ok = btns.find((b) => /\\b(delete|usuń|confirm|potwierdź)\\b/i.test((b.textContent || '').trim()));
      if (ok && typeof ok.click === 'function') { ok.click(); return { clicked: true }; }
      return { clicked: false };
    })()`, 5_000);
    if (!confirmDel?.clicked) return { ok: false, deleted: false, reason: 'confirm_button_not_found' };
    return { ok: true, deleted: true };
  } catch (err) {
    return { ok: false, deleted: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
