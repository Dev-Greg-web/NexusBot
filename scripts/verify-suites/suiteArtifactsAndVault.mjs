import { apiFetchJson, clickNav, hasErrorBoundary } from './helpers.mjs';

const LONG_TEXT =
  'To jest pełna sekcja testowa wygenerowana bez zewnętrznych kluczy AI podczas automatycznej weryfikacji Playwright verify:full. Sprawdza ona poprawność renderera dokumentów, obsługę konfiguracji znaku wodnego, stopki, źródeł oraz rzeczywisty zapis do Media Vault.';

export async function runSuiteArtifactsAndVault({ page, record }) {
  // 1. Sprawdź wszystkie 16 stylów w /api/artifacts/themes
  const themesRes = await apiFetchJson(page, '/api/artifacts/themes');
  const themes = Array.isArray(themesRes.json?.themes) ? themesRes.json.themes : [];
  record('[Artefakty] 16 stylów w /api/artifacts/themes', themesRes.status === 200 && themes.length >= 16, `status=${themesRes.status}, count=${themes.length}`);

  // 2. Generuj 5 formatów bez kluczy AI: html, md, docx, xlsx, pptx
  const createdIds = [];
  const formatChecks = [];
  const configs = [
    { format: 'html', theme: themes[0]?.id || 'auto', targetPages: 2 },
    { format: 'md', theme: themes[1]?.id || 'auto', targetPages: 1 },
    { format: 'docx', theme: themes[2]?.id || 'auto', targetPages: 2 },
    { format: 'xlsx', theme: themes[3]?.id || 'auto', xlsxScope: 'standard' },
    { format: 'pptx', theme: themes[4]?.id || 'auto', targetPages: 3 },
  ];

  for (const cfg of configs) {
    const genRes = await apiFetchJson(page, '/api/artifacts/generate', {
      method: 'POST',
      body: JSON.stringify({
        topic: `Verify Full ${cfg.format.toUpperCase()}`,
        title: `Test ${cfg.format.toUpperCase()}`,
        format: cfg.format,
        theme: cfg.theme,
        targetPages: cfg.targetPages,
        xlsxScope: cfg.xlsxScope,
        includeFooter: true,
        footerText: 'Stopka E2E verify:full',
        includeSources: true,
        watermark: { enabled: true, position: 'diagonal_center', text: 'TEST', opacity: 0.25, rotation: -30 },
        sections: [{ type: 'paragraph', heading: `Sekcja ${cfg.format.toUpperCase()}`, text: LONG_TEXT }],
        tables: cfg.format === 'xlsx' ? [{ title: 'Wyniki', columns: ['Metryka', 'Wartość'], rows: [['Testy', '100%'], ['Status', 'PASS']] }] : undefined,
        sources: [{ title: 'NEXUS E2E', url: 'https://example.com' }],
      }),
    });

    const assetId = genRes.json?.mediaAssetId || genRes.json?.artifact?.mediaAssetId || genRes.json?.asset?.id;
    let dlStatus = 0;
    let byteLen = 0;
    let zipOk = true;
    if (assetId) {
      createdIds.push(assetId);
      const dlInfo = await page.evaluate(async (id) => {
        const res = await fetch(`/api/media/${encodeURIComponent(id)}/download`);
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        return { status: res.status, len: bytes.length, b0: bytes[0] || 0, b1: bytes[1] || 0 };
      }, assetId);
      dlStatus = dlInfo.status;
      byteLen = dlInfo.len;
      if (cfg.format === 'docx' || cfg.format === 'xlsx' || cfg.format === 'pptx') {
        zipOk = dlInfo.b0 === 0x50 && dlInfo.b1 === 0x4b; // 'PK'
      }
    }
    const ok = (genRes.status === 200 || genRes.status === 201) && Boolean(genRes.json?.ok) && dlStatus === 200 && byteLen > 0 && zipOk;
    formatChecks.push(`${cfg.format}:${ok ? 'OK' : `FAIL(gen=${genRes.status},dl=${dlStatus},len=${byteLen},zip=${zipOk})`}`);
  }
  const allFormatsOk = formatChecks.every((c) => c.endsWith(':OK'));
  record('[Artefakty] 5 formatów (html/md/docx/xlsx/pptx) + watermark + ZIP PK', allFormatsOk, formatChecks.join(' | '));

  // 3. Media Vault: pin -> unpin -> UI -> delete-batch
  const targetId = createdIds[0];
  let vaultOk = false;
  let vaultDetail = 'brak utworzonego assetId';
  if (targetId) {
    const pinRes = await apiFetchJson(page, `/api/media/${encodeURIComponent(targetId)}/pin`, {
      method: 'PATCH',
      body: JSON.stringify({ pinned: true }),
    });
    const unpinRes = await apiFetchJson(page, `/api/media/${encodeURIComponent(targetId)}/pin`, {
      method: 'PATCH',
      body: JSON.stringify({ pinned: false }),
    });
    const uiOk = (await clickNav(page, 'Media Vault')) && !(await hasErrorBoundary(page));
    const delRes = await apiFetchJson(page, '/api/media/delete-batch', {
      method: 'POST',
      body: JSON.stringify({ ids: createdIds }),
    });
    const deletedCount = Array.isArray(delRes.json?.deletedIds) ? delRes.json.deletedIds.length : 0;
    vaultOk = uiOk && pinRes.status === 200 && unpinRes.status === 200 && delRes.status === 200 && deletedCount === createdIds.length;
    vaultDetail = `UI=${uiOk}, pin=${pinRes.status}, unpin=${unpinRes.status}, delBatch=${delRes.status}(${deletedCount}/${createdIds.length})`;
  }
  record('[Vault] Przypięcie, odpięcie, UI i usunięcie testowych plików', vaultOk, vaultDetail);
}
