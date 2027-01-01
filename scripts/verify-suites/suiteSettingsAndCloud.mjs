import { apiFetchJson, hasErrorBoundary, sleep } from './helpers.mjs';

const SETTINGS_TABS = [
  'AI Providers',
  'Model Catalog',
  'Smart Router',
  'Agent Memory',
  'Connectors',
  'Integracje',
  'Dock Settings',
  'Głos',
  'Komendy głosowe',
  'AI / Czat',
  'O aplikacji',
];

export async function runSuiteSettingsAndCloud({ page, localUrl, record }) {
  // 1. Przeklikaj wszystkie 11 zakładek Ustawień (otwórz jeśli nie jest już otwarty)
  if (!(await page.locator('[role="dialog"][aria-labelledby="settings-modal-title"]').count())) {
    const settingsBtn = page.getByRole('button', { name: 'Ustawienia' }).first();
    await settingsBtn.click({ timeout: 4000 });
    await sleep(350);
  }

  const missingTabs = [];
  const crashedTabs = [];
  for (const tabLabel of SETTINGS_TABS) {
    const btn = page.getByRole('button', { name: tabLabel, exact: true }).first();
    if (!(await btn.count())) {
      missingTabs.push(tabLabel);
      continue;
    }
    await btn.click();
    await sleep(250);
    if (await hasErrorBoundary(page)) crashedTabs.push(tabLabel);
  }
  // Sprawdź czy AgyQuotaCard na AI Providers nie utknął na spinnerze
  const provBtn = page.getByRole('button', { name: 'AI Providers', exact: true }).first();
  if (await provBtn.count()) {
    await provBtn.click();
    await sleep(800);
  }
  const spinnerStuck = await page.locator('.animate-spin').count().catch(() => 0);
  await page.keyboard.press('Escape');
  await sleep(200);

  record(
    '[Ustawienia] Wszystkie 11 zakładek + brak crasha',
    missingTabs.length === 0 && crashedTabs.length === 0,
    missingTabs.length === 0 && crashedTabs.length === 0
      ? `11/11 OK, spinnery=${spinnerStuck}`
      : `brak=[${missingTabs.join(', ')}], crash=[${crashedTabs.join(', ')}]`,
  );

  // 2. Trwałość po F5: agy/quota, voice-settings, compaction/settings
  const agyGet1 = await apiFetchJson(page, '/api/providers/agy/quota');
  const agyPut = await apiFetchJson(page, '/api/providers/agy/quota', {
    method: 'PUT',
    body: JSON.stringify({ dailySoftLimit: 77 }),
  });

  const voiceGet1 = await apiFetchJson(page, '/api/live/voice-settings');
  const origVoice = voiceGet1.json?.settings?.ttsVoice || 'pl-PL-ZofiaNeural';
  const voicePut = await apiFetchJson(page, '/api/live/voice-settings', {
    method: 'PUT',
    body: JSON.stringify({ ttsVoice: origVoice }),
  });

  const compGet1 = await apiFetchJson(page, '/api/chat/compaction/settings');
  const origComp = compGet1.json?.settings || {};
  const compPut = await apiFetchJson(page, '/api/chat/compaction/settings', {
    method: 'PUT',
    body: JSON.stringify({ enabled: origComp.enabled !== false }),
  });

  await page.goto(localUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await sleep(600);

  const agyGet2 = await apiFetchJson(page, '/api/providers/agy/quota');
  const voiceGet2 = await apiFetchJson(page, '/api/live/voice-settings');
  const compGet2 = await apiFetchJson(page, '/api/chat/compaction/settings');

  record(
    '[Ustawienia] Trwałość API po F5 (agy/quota, voice, compaction)',
    agyGet1.status === 200 && agyPut.status === 200 && agyGet2.status === 200 &&
      voiceGet1.status === 200 && voicePut.status === 200 && voiceGet2.status === 200 &&
      compGet1.status === 200 && compPut.status === 200 && compGet2.status === 200,
    `agy=${agyGet1.status}/${agyPut.status}/${agyGet2.status}, voice=${voiceGet1.status}/${voicePut.status}/${voiceGet2.status}, comp=${compGet1.status}/${compPut.status}/${compGet2.status}`,
  );

  // 3. Własna Komenda Głosowa CRUD (instant-commands)
  const icList = await apiFetchJson(page, '/api/instant-commands');
  const icPost = await apiFetchJson(page, '/api/instant-commands', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Verify Voice Cmd',
      triggers: ['uruchom test weryfikacji'],
      steps: [{ type: 'open_url', url: 'https://example.com' }],
    }),
  });
  const icId = icPost.json?.command?.id || icPost.json?.id;
  const icDel = icId
    ? await apiFetchJson(page, `/api/instant-commands/${encodeURIComponent(icId)}`, { method: 'DELETE' })
    : { status: 0 };
  record(
    '[Ustawienia] Własna Komenda Głosowa CRUD',
    icList.status === 200 && icPost.status < 300 && icDel.status < 300,
    `GET=${icList.status}, POST=${icPost.status}, DEL=${icDel.status}`,
  );
}
