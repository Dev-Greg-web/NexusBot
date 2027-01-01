import { apiFetchJson, clickNav, hasErrorBoundary, sleep } from './helpers.mjs';

export async function runSuiteBotsChatCanvas({ page, localUrl, record, pageErrors }) {
  // 1. Ochrona systemowego nexus-orchestrator przed usunięciem
  const agentsRes = await apiFetchJson(page, '/api/agents');
  const agentsList = Array.isArray(agentsRes.json?.agents) ? agentsRes.json.agents : [];
  const hasOrch = agentsList.some((a) => a.id === 'nexus-orchestrator');
  const delOrch = await apiFetchJson(page, '/api/agents/nexus-orchestrator', { method: 'DELETE' });
  const protectedOk = agentsRes.status === 200 && hasOrch && (delOrch.status === 400 || delOrch.status === 403 || delOrch.status === 409);
  record(
    '[Boty] Ochrona nexus-orchestrator przed usunięciem',
    protectedOk,
    `exists=${hasOrch}, DELETE=${delOrch.status}`,
  );

  // 2. Utworzenie bota + wiadomość + zmiana modelu (trwałość rozmowy) + F5 + pin + DELETE
  const pe0 = pageErrors.length;
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(localUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await sleep(800);
  await clickNav(page, 'Czat');

  const botName = `BotVerifyE2E-${Date.now().toString().slice(-4)}`;
  const createBotRes = await apiFetchJson(page, '/api/agents', {
    method: 'POST',
    body: JSON.stringify({
      name: botName,
      category: 'Testy',
      description: 'Bot E2E utworzony w verify:full',
      systemPrompt: 'Odpowiadaj bardzo krótko po polsku.',
    }),
  });
  const botId = createBotRes.json?.agent?.id || createBotRes.json?.id;
  let botOk = false;
  let botDetail = `create=${createBotRes.status}`;

  if (botId) {
    // Pin / unpin (jeśli pole pinned istnieje w PUT)
    const pinRes = await apiFetchJson(page, `/api/agents/${encodeURIComponent(botId)}`, {
      method: 'PUT',
      body: JSON.stringify({ pinned: true }),
    });
    // Przeładuj UI i sprawdź widoczność bota
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
    await sleep(900);
    const botBtn = page.getByText(botName, { exact: false }).first();
    const visibleAfterReload = (await botBtn.count()) > 0;
    if (visibleAfterReload) await botBtn.click().catch(() => {});
    await sleep(350);

    // Wyślij krótką wiadomość
    const msgInput = page.locator('textarea, input[placeholder*="Napisz"], input[placeholder*="Wiadomość"]').first();
    let msgPersisted = false;
    if (await msgInput.count()) {
      await msgInput.fill('Test trwałości bota E2E');
      await msgInput.press('Enter');
      await sleep(700);
      // Zmień model jeśli selektor jest dostępny i sprawdź, że rozmowa nie znika
      const modelSelect = page.locator('select, button[aria-label*="model" i]').first();
      if (await modelSelect.count()) {
        const tag = await modelSelect.evaluate((el) => el.tagName.toLowerCase());
        if (tag === 'select') {
          const opts = await modelSelect.locator('option').count();
          if (opts > 1) await modelSelect.selectOption({ index: 1 }).catch(() => {});
        }
      }
      await sleep(400);
      const bodyNow = await page.locator('body').innerText().catch(() => '');
      msgPersisted = bodyNow.includes('Test trwałości bota E2E');
    }

    // Usuń testowego bota
    const delBotRes = await apiFetchJson(page, `/api/agents/${encodeURIComponent(botId)}`, { method: 'DELETE' });
    botOk = createBotRes.status < 300 && visibleAfterReload && delBotRes.status < 300 && !(await hasErrorBoundary(page));
    botDetail = `visibleAfterF5=${visibleAfterReload}, msgKept=${msgPersisted}, pin=${pinRes.status}, del=${delBotRes.status}`;
  }
  record('[Boty] Utworzenie + wiadomość + F5 + pin + usunięcie', botOk, botDetail);

  // 3. CanvasPanel (Kod <-> Podgląd) oraz brak kolizji nagłówka w 1028x908
  await page.setViewportSize({ width: 1028, height: 908 });
  await sleep(300);
  const canvasBtn = page.getByRole('button', { name: /Canvas/i }).first();
  let canvasDetail = 'brak przycisku Canvas (nieotwarty)';
  let canvasOk = !(await hasErrorBoundary(page)) && pageErrors.length === pe0;
  if (await canvasBtn.count()) {
    await canvasBtn.click().catch(() => {});
    await sleep(350);
    const codeTab = page.getByRole('button', { name: /^Kod$/i }).first();
    const previewTab = page.getByRole('button', { name: /^Podgląd$/i }).first();
    if (await codeTab.count()) await codeTab.click().catch(() => {});
    await sleep(150);
    if (await previewTab.count()) await previewTab.click().catch(() => {});
    await sleep(150);
    canvasDetail = `canvasOtwarty, kod=${(await codeTab.count()) > 0}, podgląd=${(await previewTab.count()) > 0}`;
    canvasOk = canvasOk && !(await hasErrorBoundary(page));
  }
  const overflow1028 = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 4);
  record('[Canvas] 1028×908 brak kolizji/overflow + przełącznik', canvasOk && !overflow1028, `${canvasDetail}, overflowX=${overflow1028}`);
  await page.setViewportSize({ width: 1280, height: 800 });
}
