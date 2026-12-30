import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import { chromeAuthBarrier } from './chromeAuthBarrier.ts';
import { assertPublicHttpUrl } from './ssrfGuard.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { chromeSessionManager } from './chromeSessionManager.ts';

export async function executeChromeSessionTool(
  toolName: string,
  args: Record<string, unknown>,
  opts: { taskId?: string; started: number; signal?: AbortSignal },
): Promise<ComputerToolResult> {
  const base = { toolName, source: 'local_fs' as const };
  const elapsed = () => Date.now() - opts.started;

  if (toolName === 'browser_session_status') {
    await chromeSessionManager.probe();
    const status = chromeSessionManager.getStatus();
    const awaiting = chromeAuthBarrier.listAwaiting();
    return {
      ...base,
      ok: true,
      status: 'verified',
      text: status.connected
        ? `Chrome session connected on port ${status.port} (${status.tabCount} tab(s), profile: ${status.userDataDir}).${awaiting.length ? ` Awaiting human auth: ${awaiting.map((a) => `${a.kind} (${a.currentUrl})`).join(', ')}.` : ''}`
        : `Chrome session state: ${status.state}${status.lastError ? ` — ${status.lastError}` : ''}.`,
      raw: { session: status, awaitingHumanAuth: awaiting },
      verified: true,
      durationMs: elapsed(),
    };
  }

  const status = await chromeSessionManager.ensureConnected({ startIfMissing: true });
  const port = status.port;

  if (toolName === 'browser_tabs') {
    const targets = await chromeSessionManager.cdp.listTargets(port);
    chromeSessionManager.registry.syncWithTargets(targets);
    const tabs = chromeSessionManager.registry.listTabs();
    return {
      ...base,
      ok: true,
      status: 'verified',
      text: tabs.length === 0
        ? 'No open Chrome tabs.'
        : tabs.map((t, i) => `${i + 1}. [${t.targetId}] ${t.title || '(untitled)'} — ${t.url}${t.taskId ? ` (task: ${t.taskId})` : ''}`).join('\n'),
      raw: { tabs },
      verified: true,
      durationMs: elapsed(),
    };
  }

  const resolveTargetId = async (): Promise<string> => {
    const explicit = typeof args.targetId === 'string' && args.targetId.trim() ? args.targetId.trim() : undefined;
    if (explicit) return explicit;
    if (opts.taskId) {
      const owned = chromeSessionManager.registry.getTabForTask(opts.taskId);
      if (owned) return owned.targetId;
    }
    const targets = await chromeSessionManager.cdp.listTargets(port);
    if (targets.length > 0) return targets[0].id;
    const created = await chromeSessionManager.cdp.createTarget(port, 'about:blank');
    chromeSessionManager.registry.registerTab({ targetId: created.id, url: created.url, taskId: opts.taskId });
    return created.id;
  };

  if (toolName === 'browser_navigate') {
    const url = String(args.url);
    if (!/^https?:\/\//i.test(url)) {
      return { ...base, ok: false, status: 'blocked', text: '', error: 'Only http:// and https:// URLs are allowed.', verified: false, durationMs: elapsed() };
    }
    try {
      await assertPublicHttpUrl(url);
    } catch (err) {
      return {
        ...base,
        ok: false,
        status: 'blocked',
        text: '',
        error: `Blocked non-public URL for browser_navigate: ${err instanceof Error ? err.message : String(err)}`,
        verified: false,
        durationMs: elapsed(),
      };
    }
    const { target } = await chromeSessionManager.openOrFocusUrl(url, { taskId: opts.taskId });
    await chromeSessionManager.registry.runSerialized(target.id, async () => {
      await chromeSessionManager.cdp.navigate(port, target.id, url, 15_000);
    });
    const barrier = await chromeAuthBarrier.inspectTarget(chromeSessionManager, target.id, { taskId: opts.taskId, expectedOrigin: url });
    if (barrier.blocked) {
      return {
        ...base,
        ok: true,
        status: 'executed',
        text: `[AWAITING_HUMAN_AUTH: ${barrier.kind}] ${barrier.reason}`,
        raw: { targetId: target.id, url: barrier.url, barrier, awaitingHumanAuth: true },
        verified: false,
        durationMs: elapsed(),
      };
    }
    return {
      ...base,
      ok: true,
      status: 'verified',
      text: `Navigated tab ${target.id} to ${barrier.url || url} (${barrier.title || 'untitled'}).`,
      raw: { targetId: target.id, url: barrier.url || url, title: barrier.title },
      verified: true,
      durationMs: elapsed(),
    };
  }

  const targetId = await resolveTargetId();

  if (toolName === 'browser_close_tab') {
    const ok = await chromeSessionManager.cdp.closeTarget(port, targetId);
    chromeSessionManager.registry.removeTab(targetId);
    return {
      ...base,
      ok,
      status: ok ? 'verified' : 'error',
      text: ok ? `Closed tab ${targetId}.` : `Failed to close tab ${targetId}.`,
      error: ok ? undefined : 'Target close failed.',
      verified: ok,
      durationMs: elapsed(),
    };
  }

  if (toolName === 'browser_read_dom') {
    const maxChars = typeof args.maxChars === 'number' ? Math.min(20000, Math.max(200, Math.round(args.maxChars))) : 6000;
    const selector = typeof args.selector === 'string' && args.selector.trim() ? args.selector.trim() : undefined;
    const data = await chromeSessionManager.registry.runSerialized(targetId, async () => {
      const expr = selector
        ? `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return { url: location.href, title: document.title, found: !!el, text: (el?.innerText || el?.textContent || '').slice(0, ${maxChars}) }; })()`
        : `({ url: location.href, title: document.title, found: true, text: (document.body?.innerText || '').slice(0, ${maxChars}) })`;
      return chromeSessionManager.cdp.evaluate<{ url: string; title: string; found: boolean; text: string }>(port, targetId, expr, 10_000);
    });
    const barrier = await chromeAuthBarrier.inspectTarget(chromeSessionManager, targetId, { taskId: opts.taskId });
    const prefix = barrier.blocked ? `[AWAITING_HUMAN_AUTH: ${barrier.kind}] ${barrier.reason}\n` : '';
    return {
      ...base,
      ok: Boolean(data?.found),
      status: barrier.blocked ? 'executed' : data?.found ? 'verified' : 'error',
      text: `${prefix}URL: ${data?.url ?? ''}\nTitle: ${data?.title ?? ''}\n${data?.text ?? ''}`,
      raw: { targetId, ...data, barrier: barrier.blocked ? barrier : undefined },
      error: data?.found ? undefined : `Selector "${selector}" not found.`,
      verified: Boolean(data?.found) && !barrier.blocked,
      durationMs: elapsed(),
    };
  }

  if (toolName === 'browser_click_selector') {
    const selector = String(args.selector);
    const res = await chromeSessionManager.registry.runSerialized(targetId, async () =>
      chromeSessionManager.cdp.evaluate<{ clicked: boolean; url: string; text?: string }>(
        port,
        targetId,
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return { clicked: false, url: location.href }; el.scrollIntoView({ block: 'center' }); el.click(); return { clicked: true, url: location.href, text: (el.innerText || el.textContent || '').trim().slice(0, 120) }; })()`,
        10_000,
      ),
    );
    return {
      ...base,
      ok: Boolean(res?.clicked),
      status: res?.clicked ? 'executed' : 'error',
      text: res?.clicked ? `Clicked "${selector}" (${res.text || 'element'}) on ${res.url}.` : `Selector "${selector}" not found.`,
      raw: { targetId, selector, ...res },
      error: res?.clicked ? undefined : `Selector "${selector}" not found.`,
      verified: false,
      durationMs: elapsed(),
    };
  }

  if (toolName === 'browser_type_selector') {
    const selector = String(args.selector);
    const text = String(args.text);
    const clear = args.clear !== false;
    const res = await chromeSessionManager.registry.runSerialized(targetId, async () =>
      chromeSessionManager.cdp.evaluate<{ typed: boolean; valueLength?: number }>(
        port,
        targetId,
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return { typed: false }; el.focus(); const next = ${clear ? JSON.stringify(text) : `(el.value || '') + ${JSON.stringify(text)}`}; if ('value' in el) { const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set; if (setter) setter.call(el, next); else el.value = next; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return { typed: true, valueLength: next.length }; } el.textContent = next; el.dispatchEvent(new Event('input', { bubbles: true })); return { typed: true, valueLength: next.length }; })()`,
        10_000,
      ),
    );
    return {
      ...base,
      ok: Boolean(res?.typed),
      status: res?.typed ? 'verified' : 'error',
      text: res?.typed ? `Typed ${res.valueLength ?? text.length} chars into "${selector}".` : `Selector "${selector}" not found.`,
      raw: { targetId, selector, ...res },
      error: res?.typed ? undefined : `Selector "${selector}" not found.`,
      verified: Boolean(res?.typed),
      durationMs: elapsed(),
    };
  }

  if (toolName === 'browser_wait_for') {
    const selector = String(args.selector);
    const timeoutMs = typeof args.timeoutMs === 'number' ? Math.min(30_000, Math.max(500, Math.round(args.timeoutMs))) : 10_000;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (killSwitch.isStopped() || opts.signal?.aborted) {
        return {
          ...base,
          ok: false,
          status: 'blocked',
          text: '',
          error: killSwitch.isStopped() ? 'Emergency Stop active.' : 'browser_wait_for aborted.',
          verified: false,
          durationMs: elapsed(),
        };
      }
      const found = await chromeSessionManager.cdp.evaluate<boolean>(
        port,
        targetId,
        `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
        3_000,
      );
      if (found) {
        return {
          ...base,
          ok: true,
          status: 'verified',
          text: `Element "${selector}" appeared in tab ${targetId}.`,
          raw: { targetId, selector, found: true },
          verified: true,
          durationMs: elapsed(),
        };
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    return {
      ...base,
      ok: false,
      status: 'error',
      text: `Timed out waiting for "${selector}" after ${timeoutMs}ms.`,
      error: `Element "${selector}" did not appear within ${timeoutMs}ms.`,
      verified: false,
      durationMs: elapsed(),
    };
  }

  return { ...base, ok: false, status: 'error', text: '', error: `Unknown Chrome session tool: ${toolName}`, verified: false, durationMs: elapsed() };
}
