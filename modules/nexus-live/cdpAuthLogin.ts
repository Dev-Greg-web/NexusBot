import type { CdpPageLike } from './cdpYoutubeActions.ts';

type CdpLoginPage = CdpPageLike & {
  locator: (selector: string) => {
    first: () => {
      isVisible: (opts?: { timeout?: number }) => Promise<boolean>;
      fill: (val: string, opts?: { timeout?: number }) => Promise<void>;
      click: (opts?: { timeout?: number }) => Promise<void>;
    };
  };
  keyboard: { press: (key: string) => Promise<void> };
};

const USER_SELECTORS = [
  'input[type="email"]',
  'input[autocomplete="username"]',
  'input[name*="email" i]',
  'input[name*="user" i]',
  'input[name*="login" i]',
  'input[id*="email" i]',
  'input[id*="user" i]',
  'input[type="text"]',
];

const PASS_SELECTORS = [
  'input[type="password"]',
  'input[autocomplete="current-password"]',
];

const SUBMIT_SELECTORS = [
  'button[type="submit"]',
  'input[type="submit"]',
  'button:has-text("Dalej")',
  'button:has-text("Next")',
  'button:has-text("Zaloguj")',
  'button:has-text("Sign in")',
  'button:has-text("Log in")',
];

const BARRIER_RE = /(captcha|recaptcha|hcaptcha|turnstile|two-factor|2fa|verification code|kod weryfikacyjny|uwierzytelnianie dwuskładnikowe|sprawdź telefon)/i;

async function findVisibleSelector(page: CdpLoginPage, selectors: string[], timeoutMs = 800): Promise<string | null> {
  for (const sel of selectors) {
    try {
      const ok = await page.locator(sel).first().isVisible({ timeout: timeoutMs });
      if (ok) return sel;
    } catch { /* next */ }
  }
  return null;
}

export async function fillBrowserCredentials(
  args: Record<string, unknown>,
  deps: {
    getAllPages: () => Promise<CdpLoginPage[]>;
    getActivePage: (pages: CdpLoginPage[]) => CdpLoginPage | null;
    setActivePage: (page: CdpLoginPage) => void;
  },
): Promise<{ ok: boolean; summary: string }> {
  const login = String(args.login ?? args.username ?? args.email ?? '').trim();
  const password = String(args.password ?? '');
  const submit = args.submit !== false;
  if (!login && !password) {
    return { ok: false, summary: 'Podaj login lub hasło, aby wypełnić formularz logowania.' };
  }

  const pages = await deps.getAllPages();
  const page = deps.getActivePage(pages);
  if (!page) return { ok: false, summary: 'Brak otwartej karty z formularzem logowania.' };

  let parsedUrl: URL;
  try { parsedUrl = new URL(page.url()); } catch { return { ok: false, summary: 'Nieprawidłowy adres strony logowania.' }; }
  const isSafe = parsedUrl.protocol === 'https:' || parsedUrl.hostname === '127.0.0.1' || parsedUrl.hostname === 'localhost';
  if (!isSafe) {
    return { ok: false, summary: `Zablokowano wpisanie hasła na niezabezpieczonej stronie (${parsedUrl.protocol}). Wymagane HTTPS.` };
  }

  await page.bringToFront();
  deps.setActivePage(page);

  let filledLogin = false;
  let filledPass = false;

  if (login) {
    const userSel = await findVisibleSelector(page, USER_SELECTORS, 600);
    if (userSel) {
      await page.locator(userSel).first().fill(login, { timeout: 3000 });
      filledLogin = true;
    }
  }

  let passSel = password ? await findVisibleSelector(page, PASS_SELECTORS, 500) : null;

  // Obsługa logowania 2-etapowego (np. Google/Microsoft: najpierw email → Dalej → hasło)
  if (filledLogin && password && !passSel) {
    const nextBtn = await findVisibleSelector(page, SUBMIT_SELECTORS, 500);
    if (nextBtn) await page.locator(nextBtn).first().click({ timeout: 3000 }).catch(() => {});
    else await page.keyboard.press('Enter');
    await new Promise((r) => setTimeout(r, 1200));
    passSel = await findVisibleSelector(page, PASS_SELECTORS, 1500);
  }

  if (password && passSel) {
    await page.locator(passSel).first().fill(password, { timeout: 3000 });
    filledPass = true;
  }

  if (!filledLogin && !filledPass) {
    return { ok: false, summary: `Nie znaleziono widocznego formularza logowania na stronie ${parsedUrl.hostname}.` };
  }

  if (submit) {
    const btn = await findVisibleSelector(page, SUBMIT_SELECTORS, 500);
    if (btn) await page.locator(btn).first().click({ timeout: 3000 }).catch(() => {});
    else await page.keyboard.press('Enter');
    await new Promise((r) => setTimeout(r, 1200));
  }

  const bodyText = await page
    .evaluate<string>('((document.body && document.body.innerText) || "").slice(0, 2000)' as unknown as () => string)
    .catch(() => '');
  if (BARRIER_RE.test(bodyText)) {
    return { ok: true, summary: `Wypełniono dane na ${parsedUrl.hostname}, ale strona wymaga CAPTCHA lub kodu 2FA — dokończ proszę ręcznie.` };
  }

  return {
    ok: true,
    summary: `Wypełniono formularz logowania na ${parsedUrl.hostname}${submit ? ' i zatwierdzono' : ''}.`,
  };
}
