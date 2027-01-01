import { apiFetchJson, clickNav, ensureBetaToggle, hasErrorBoundary, sleep } from './helpers.mjs';

export async function runSuiteVideoMissionsAppStudio({ page, localUrl, record, pageErrors }) {
  // 1. Włącz Beta jeśli wyłączone
  const betaOn = await ensureBetaToggle(page, true);
  record('[Beta] Włączenie funkcji eksperymentalnych', betaOn, `betaOn=${betaOn}`);

  // 2. Video Studio API (lista projektów) + UI
  const projectsList = await apiFetchJson(page, '/api/motion/projects');
  const videoUiOk = (await clickNav(page, 'Video Studio')) && !(await hasErrorBoundary(page));
  record(
    '[Video Studio] Lista projektów + UI',
    projectsList.status === 200 && videoUiOk,
    `UI=${videoUiOk}, GET=${projectsList.status}`,
  );

  // 3. Misje PERSISTENT (check-script http_json przeciw lokalnemu /api/health + CRUD)
  const missionList = await apiFetchJson(page, '/api/missions');
  const checkRes = await apiFetchJson(page, '/api/missions/check-script/test', {
    method: 'POST',
    body: JSON.stringify({
      mode: 'http_json',
      url: `${localUrl}/api/health`,
      allowLocalhost: true,
    }),
  });
  const createMission = await apiFetchJson(page, '/api/missions', {
    method: 'POST',
    body: JSON.stringify({
      title: 'Verify E2E Mission',
      goalPrompt: 'Monitoruj /api/health lokalnie w verify:full',
      checkScript: { mode: 'http_json', url: `${localUrl}/api/health` },
      intervalMinutes: 60,
    }),
  });
  const missionId = createMission.json?.mission?.id || createMission.json?.id;
  const delMission = missionId
    ? await apiFetchJson(page, `/api/missions/${encodeURIComponent(missionId)}`, { method: 'DELETE' })
    : { status: 0 };
  record(
    '[Misje] PERSISTENT check-script + lista (+ CRUD)',
    missionList.status === 200 && checkRes.status < 500 && createMission.status < 500,
    `GET=${missionList.status}, check=${checkRes.status}, POST=${createMission.status}, DEL=${delMission.status}`,
  );

  // 4. App Studio Lite (templates, create project, UI, save/delete)
  const tplRes = await apiFetchJson(page, '/api/app-studio/templates');
  const tplCount = Array.isArray(tplRes.json?.templates) ? tplRes.json.templates.length : 0;
  const appCreate = await apiFetchJson(page, '/api/app-studio/projects', {
    method: 'POST',
    body: JSON.stringify({ title: 'Verify Calc E2E', templateId: 'calculator' }),
  });
  const appId = appCreate.json?.project?.id;
  let appDelStatus = 0;
  if (appId) {
    const appDel = await apiFetchJson(page, `/api/app-studio/projects/${encodeURIComponent(appId)}`, { method: 'DELETE' });
    appDelStatus = appDel.status;
  }
  await clickNav(page, 'Czat');
  const studioBtn = page.getByRole('button', { name: /App Studio/i }).first();
  let studioUiOk = false;
  if (await studioBtn.count()) {
    await studioBtn.click();
    await sleep(400);
    studioUiOk = !(await hasErrorBoundary(page));
    const closeBtn = page.getByRole('button', { name: /Zamknij|Close|×/i }).first();
    if (await closeBtn.count()) await closeBtn.click().catch(() => {});
    else await page.keyboard.press('Escape');
    await sleep(300);
  }
  record(
    '[App Studio] Templates + projekt CRUD + UI',
    tplRes.status === 200 && tplCount >= 2 && appCreate.status === 201 && appDelStatus === 200 && studioUiOk,
    `tpl=${tplCount}, POST=${appCreate.status}, DEL=${appDelStatus}, UI=${studioUiOk}`,
  );

  // 5. Nauka & Pulpit bez ErrorBoundary
  const pe0 = pageErrors.length;
  const learnOk = (await clickNav(page, 'Nauka')) && !(await hasErrorBoundary(page));
  const desktopOk = (await clickNav(page, 'Pulpit')) && !(await hasErrorBoundary(page));
  record('[Beta Widoki] Nauka & Pulpit', learnOk && desktopOk && pageErrors.length === pe0, `Nauka=${learnOk}, Pulpit=${desktopOk}`);

  // 6. Background tasks: POST -> GET -> cancel
  const taskCreate = await apiFetchJson(page, '/api/tasks', {
    method: 'POST',
    body: JSON.stringify({ agentId: 'nexus-orchestrator', prompt: 'Verify background task E2E', autoStart: false }),
  });
  const taskId = taskCreate.json?.task?.id || taskCreate.json?.id;
  const taskList = await apiFetchJson(page, '/api/tasks');
  const taskCancel = taskId
    ? await apiFetchJson(page, `/api/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' })
    : { status: 0 };
  record(
    '[Tasks] Background task POST → GET → cancel',
    taskList.status === 200 && taskCreate.status < 500 && taskCancel.status < 500,
    `POST=${taskCreate.status}, GET=${taskList.status}, cancel=${taskCancel.status}`,
  );

  // 7. Proaktywność & Orkiestrator (local 200)
  const propRes = await apiFetchJson(page, '/api/proactive/proposals');
  const settRes = await apiFetchJson(page, '/api/proactive/settings');
  const orchRes = await apiFetchJson(page, '/api/orchestrator');
  record(
    '[Proaktywność & Orkiestracja] Endpointy local HTTP 200',
    propRes.status === 200 && settRes.status === 200 && orchRes.status === 200,
    `proposals=${propRes.status}, settings=${settRes.status}, orchestrator=${orchRes.status}`,
  );

  // 8. Wyłączenie Beta i potwierdzenie natychmiastowego zniknięcia z paska bocznego bez F5
  const betaOff = await ensureBetaToggle(page, false);
  await sleep(250);
  const hiddenAfterOff = [];
  for (const label of ['Mission Control', 'Nauka', 'Video Studio', 'Pulpit']) {
    const cnt = await page.getByRole('button', { name: label, exact: true }).count();
    if (cnt === 0) hiddenAfterOff.push(label);
  }
  record(
    '[Beta] Wyłączenie natychmiast ukrywa widoki (bez F5)',
    betaOff && hiddenAfterOff.length === 4,
    `betaOff=${betaOff}, ukryte=${hiddenAfterOff.length}/4 (${hiddenAfterOff.join(', ')})`,
  );
}
