import { emitTaskEvent } from '../../shared/event-hub/eventHub.ts';
import type { ChromeSessionManager } from './chromeSessionManager.ts';

export type AuthBarrierKind = 'login_required' | 'mfa_required' | 'captcha_required';

export interface AuthBarrierDetection {
  blocked: boolean;
  kind?: AuthBarrierKind;
  url?: string;
  title?: string;
  reason?: string;
}

export interface AwaitingHumanAuthState {
  taskId: string;
  targetId: string;
  kind: AuthBarrierKind;
  originalUrl: string;
  currentUrl: string;
  reason: string;
  detectedAt: string;
}

const LOGIN_HOST_RE = /^(accounts\.google\.com|login\.microsoftonline\.com|login\.live\.com|appleid\.apple\.com|github\.com\/login|auth0\.com)/i;
const MFA_URL_RE = /(\/challenge\/(totp|ipp|dp|pwd|sk|selection|bc)|\/mfa|\/2fa|\/two-factor|\/verify)/i;
const MFA_TEXT_RE = /\b(2-step verification|two-factor authentication|enter the code|verification code|approve sign-in|confirm it's you|weryfikacja dwuetapowa|kod weryfikacyjny)\b/i;
const CAPTCHA_TEXT_RE = /\b(verify you are human|checking your browser|just a moment\.\.\.|attention required! \| cloudflare|captcha|recaptcha|hcaptcha|turnstile|i'm not a robot|nie jestem robotem)\b/i;
const LOGIN_TEXT_RE = /\b(sign in to continue|log in to continue|zaloguj się|please sign in|you must be logged in|authentication required|use your google account)\b/i;

export function detectLiveAuthBarrier(url: string, title: string, textSample: string): AuthBarrierDetection {
  const sample = `${title} ${textSample.slice(0, 1500)}`;
  let hostAndPath = '';
  let pathname = '';
  try {
    const parsed = new URL(url);
    hostAndPath = `${parsed.hostname}${parsed.pathname}`.toLowerCase();
    pathname = parsed.pathname.toLowerCase();
  } catch {
    hostAndPath = url.toLowerCase();
    pathname = url.toLowerCase();
  }

  if (CAPTCHA_TEXT_RE.test(sample)) {
    return {
      blocked: true,
      kind: 'captcha_required',
      url,
      title,
      reason: `CAPTCHA or anti-bot verification detected on ${url}. Complete it manually in the NEXUS Chrome window.`,
    };
  }
  if (MFA_URL_RE.test(pathname) || MFA_TEXT_RE.test(sample)) {
    return {
      blocked: true,
      kind: 'mfa_required',
      url,
      title,
      reason: `MFA/2FA verification detected on ${url}. Complete verification manually in the NEXUS Chrome window.`,
    };
  }
  if (LOGIN_HOST_RE.test(hostAndPath) || (textSample.length < 1800 && LOGIN_TEXT_RE.test(sample))) {
    return {
      blocked: true,
      kind: 'login_required',
      url,
      title,
      reason: `Sign-in required on ${url}. Log in manually in the NEXUS Chrome window.`,
    };
  }
  return { blocked: false, url, title };
}

class ChromeAuthBarrierTracker {
  private awaiting = new Map<string, AwaitingHumanAuthState>();

  getAwaiting(taskId: string): AwaitingHumanAuthState | undefined {
    return this.awaiting.get(taskId);
  }

  listAwaiting(): AwaitingHumanAuthState[] {
    return [...this.awaiting.values()];
  }

  clearAwaiting(taskId: string, opts?: { emitResume?: boolean; url?: string }): AwaitingHumanAuthState | undefined {
    const prev = this.awaiting.get(taskId);
    if (!prev) return undefined;
    this.awaiting.delete(taskId);
    if (opts?.emitResume) {
      emitTaskEvent({
        type: 'browser.auth_resumed',
        taskId,
        targetId: prev.targetId,
        url: opts.url ?? prev.originalUrl,
        kind: prev.kind,
      });
    }
    return prev;
  }

  async inspectTarget(
    manager: ChromeSessionManager,
    targetId: string,
    opts?: { taskId?: string; expectedOrigin?: string },
  ): Promise<AuthBarrierDetection> {
    const port = manager.getStatus().port;
    const snap = await manager.cdp.evaluate<{ url?: string; title?: string; text?: string }>(
      port,
      targetId,
      `({ url: location.href, title: document.title, text: (document.body?.innerText || '').slice(0, 1800) })`,
      5_000,
    );
    const url = String(snap?.url ?? '');
    const title = String(snap?.title ?? '');
    const text = String(snap?.text ?? '');
    const detection = detectLiveAuthBarrier(url, title, text);

    if (opts?.taskId) {
      if (detection.blocked && detection.kind) {
        const state: AwaitingHumanAuthState = {
          taskId: opts.taskId,
          targetId,
          kind: detection.kind,
          originalUrl: opts.expectedOrigin ?? url,
          currentUrl: url,
          reason: detection.reason ?? 'Human authentication required.',
          detectedAt: new Date().toISOString(),
        };
        const alreadySame = this.awaiting.get(opts.taskId);
        this.awaiting.set(opts.taskId, state);
        if (!alreadySame || alreadySame.kind !== state.kind || alreadySame.currentUrl !== state.currentUrl) {
          emitTaskEvent({
            type: 'browser.auth_required',
            taskId: opts.taskId,
            targetId,
            url,
            kind: detection.kind,
            reason: state.reason,
          });
        }
      } else if (this.awaiting.has(opts.taskId)) {
        this.clearAwaiting(opts.taskId, { emitResume: true, url });
      }
    }
    return detection;
  }
}

export const chromeAuthBarrier = new ChromeAuthBarrierTracker();
