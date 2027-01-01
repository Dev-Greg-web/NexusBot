export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function clickNav(page, label) {
  const btn = page.getByRole('button', { name: label, exact: true }).first();
  if (await btn.count()) {
    await btn.click({ timeout: 4000 });
    await sleep(300);
    return true;
  }
  return false;
}

export async function hasErrorBoundary(page) {
  const bodyText = await page.locator('body').innerText().catch(() => '');
  return /coś poszło nie tak|something went wrong|unexpected error|error boundary/i.test(bodyText);
}

export async function getSessionCsrf(page) {
  return page.evaluate(async () => {
    const res = await fetch('/api/auth/session', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    return data.csrfToken || '';
  });
}

export async function apiFetchJson(page, path, options = {}) {
  return page.evaluate(async ({ url, opts }) => {
    const sRes = await fetch('/api/auth/session', { method: 'POST' });
    const { csrfToken } = await sRes.json().catch(() => ({}));
    const headers = {
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(csrfToken ? { 'X-Nexus-Csrf': csrfToken } : {}),
      ...(opts.headers || {}),
    };
    const res = await fetch(url, { ...opts, headers });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-json */ }
    return { status: res.status, ok: res.ok, json, text: text.slice(0, 300) };
  }, { url: path, opts: options });
}

export async function ensureBetaToggle(page, enabled) {
  const settingsBtn = page.getByRole('button', { name: 'Ustawienia' }).first();
  await settingsBtn.click({ timeout: 4000 });
  await sleep(300);
  const aboutTab = page.getByRole('button', { name: 'O aplikacji', exact: true }).first();
  if (await aboutTab.count()) {
    await aboutTab.click();
    await sleep(250);
  }
  const toggle = page.getByLabel(/Pokaż funkcje eksperymentalne/i).first();
  let ok = false;
  if (await toggle.count()) {
    if (enabled) await toggle.check({ force: true });
    else await toggle.uncheck({ force: true });
    await sleep(250);
    const checked = await toggle.isChecked().catch(() => !enabled);
    ok = checked === enabled;
  }
  await page.keyboard.press('Escape');
  await sleep(200);
  return ok;
}
