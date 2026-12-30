/**
 * Live Windows end-to-end verification for:
 *  - CEL 1: AppLifecycleManager (Word, PowerPoint, pre-existing preservation, unsaved doc safety)
 *  - CEL 2: Professional Presentation Design Engine (6 distinct layouts + COM effects)
 *  - CEL 3: Mandatory Visual QA (inspect + native PowerPoint COM PNG preview export)
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appLifecycleManager } from '../modules/computer-use/appLifecycleManager.ts';
import { executePresentationTool } from '../modules/presentations/presentationService.ts';
import { verifyDocxFile, verifyPptxFile } from '../modules/tasks/taskVerifier.ts';

const ARTIFACT_PREVIEW_DIR =
  'C:\\Users\\Asus\\.gemini\\antigravity\\brain\\649a9539-6a24-4354-96c7-b4689fcd892b\\scratch\\pres_previews';
const TEMP_DIR = path.join(os.tmpdir(), `nexus-e2e-${Date.now()}`);
mkdirSync(TEMP_DIR, { recursive: true });
mkdirSync(ARTIFACT_PREVIEW_DIR, { recursive: true });

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
}

function getPids(procName) {
  try {
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command',
       `Get-Process -Name '${procName}' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id`],
      { encoding: 'utf8', timeout: 5000, windowsHide: true },
    ).trim();
    return out ? out.split(/\r?\n/).map((s) => Number(s.trim())).filter((n) => n > 0) : [];
  } catch {
    return [];
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function findOfficeExe(exeName) {
  const candidates = [
    `C:\\Program Files\\Microsoft Office\\root\\Office16\\${exeName}`,
    `C:\\Program Files (x86)\\Microsoft Office\\root\\Office16\\${exeName}`,
  ];
  return candidates.find((p) => existsSync(p)) || null;
}

function closeWordDocQuietly(pid) {
  try {
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command',
       `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { try { $w = [System.Runtime.InteropServices.Marshal]::GetActiveObject('Word.Application'); foreach ($d in @($w.Documents)) { $d.Saved = $true; $d.Close($false) }; $w.Quit($false) } catch {}; Start-Sleep -Milliseconds 300; $p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue } }`],
      { encoding: 'utf8', timeout: 8000, windowsHide: true },
    );
  } catch { /* ignore */ }
}

async function runWordDocTest() {
  const wordExe = findOfficeExe('WINWORD.EXE');
  if (!wordExe) {
    record('TEST 1 WORD LIFECYCLE', false, 'WINWORD.EXE not found');
    return;
  }
  const docxPath = path.join(TEMP_DIR, 'nexus-word-test.docx');
  const taskId = 'live-word-lifecycle';
  const beforePids = new Set(getPids('WINWORD'));
  appLifecycleManager.beginTask(taskId);
  const preSnap = appLifecycleManager.snapshotBeforeLaunch(taskId, wordExe);

  // Create Word doc via COM (captures real Word PID)
  const pyOut = execFileSync(
    'python',
    ['-c', `
import json, time, subprocess, win32com.client, pythoncom
pythoncom.CoInitialize()
def pids():
    try:
        o = subprocess.check_output(['powershell.exe','-NoProfile','-NonInteractive','-Command','Get-Process WINWORD -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id'], encoding='utf8', timeout=5)
        return {int(x.strip()) for x in o.splitlines() if x.strip().isdigit()}
    except Exception:
        return set()
before = pids()
wd = win32com.client.DispatchEx('Word.Application')
wd.Visible = True
time.sleep(0.5)
after = pids()
new_pids = sorted(after - before)
doc = wd.Documents.Add()
doc.Content.Text = 'NEXUS LIFECYCLE WORD TEST'
doc.SaveAs2(r'${docxPath}')
print(json.dumps({'pid': new_pids[0] if new_pids else None, 'saved': True}))
`],
    { encoding: 'utf8', timeout: 25_000, windowsHide: true },
  ).trim();
  const info = JSON.parse(pyOut);
  const tracked = appLifecycleManager.recordLaunchAfter(taskId, preSnap, wordExe, pyOut);
  if (existsSync(docxPath)) appLifecycleManager.registerExpectedOutputFile(taskId, docxPath);

  const cleanup = await appLifecycleManager.cleanupTaskApps(taskId, 'COMPLETED', { gracefulTimeoutMs: 5000 });
  await sleep(500);
  // Word holds an exclusive lock on the open .docx; verify content after graceful close releases the lock
  const docxVerify = verifyDocxFile(docxPath, 'NEXUS LIFECYCLE WORD TEST');
  const afterPids = new Set(getPids('WINWORD'));
  const wordPidExited = info.pid ? !afterPids.has(info.pid) : cleanup.apps.every((a) => a.verifiedClosed);

  record(
    'TEST 1 WORD LIFECYCLE',
    Boolean(docxVerify.valid && tracked && cleanup.apps[0]?.status === 'closed' && wordPidExited),
    `trackedPid=${tracked?.pid ?? 'none'} docxValid=${docxVerify.valid} cleanupStatus=${cleanup.apps[0]?.status} exited=${wordPidExited} reason="${cleanup.apps[0]?.closeReason}"`,
  );
  // Ensure clean if something stayed
  if (info.pid && !beforePids.has(info.pid) && getPids('WINWORD').includes(info.pid)) {
    closeWordDocQuietly(info.pid);
  }
}

async function runPowerPointTest() {
  const pptExe = findOfficeExe('POWERPNT.EXE');
  if (!pptExe) {
    record('TEST 2 POWERPOINT LIFECYCLE', false, 'POWERPNT.EXE not found');
    return;
  }
  const outPptx = path.join(TEMP_DIR, 'nexus-showcase.pptx');
  const taskId = 'live-ppt-presentation';
  appLifecycleManager.beginTask(taskId);

  const spec = {
    title: 'NEXUS AI — Architektura i Efektywność',
    theme: 'executive_navy',
    plan: {
      topic: 'NEXUS Computer Use & Presentation Engine',
      audience: 'Zespół inżynierski',
      coreThesis: 'Bezpieczna automatyzacja Windows z automatycznym cyklem życia aplikacji i kontrolą wizualną slajdów.',
      slideOutline: [
        { slideNumber: 1, layout: 'hero', purpose: 'Open', keyMessage: 'NEXUS Presentation Engine' },
        { slideNumber: 2, layout: 'statistics', purpose: 'Impact', keyMessage: 'Kluczowe metryki' },
        { slideNumber: 3, layout: 'comparison', purpose: 'Compare', keyMessage: 'Ręczne vs NEXUS' },
        { slideNumber: 4, layout: 'process_diagram', purpose: 'Workflow', keyMessage: 'Etapy wykonania' },
        { slideNumber: 5, layout: 'chart', purpose: 'Data', keyMessage: 'Oszczędność czasu' },
        { slideNumber: 6, layout: 'conclusion', purpose: 'Close', keyMessage: 'Wnioski i kolejne kroki' },
      ],
    },
    slides: [
      {
        layout: 'hero',
        kicker: 'NEXUS PLATFORM',
        title: 'Profesjonalne Prezentacje z Kontrolą Wizualną',
        subtitle: 'Zintegrowany silnik projektowania slajdów, bezpiecznego cyklu życia aplikacji i obowiązkowego Visual QA.',
        badges: ['6 Layoutów', 'PowerPoint COM', 'Visual QA'],
      },
      {
        layout: 'statistics',
        kicker: 'WYNIKI WDROŻENIA',
        title: 'Kluczowe wskaźniki jakości systemu',
        stats: [
          { value: '12', label: 'Gotowych layoutów', delta: 'Modular Grid', detail: 'Hero, Chart, Timeline, Cards i inne.' },
          { value: '100%', label: 'Weryfikacji OOXML', delta: 'Zero fake PPTX', detail: 'Sprawdzana struktura ZIP i treść slajdów.' },
          { value: '0', label: 'Wycieków procesów', delta: 'Isolated COM', detail: 'Ciche zamykanie tylko własnych PID.' },
        ],
        takeaway: 'Każda prezentacja przechodzi inspekcję geometrii oraz eksport podglądów PNG przed raportem końcowym.',
      },
      {
        layout: 'comparison',
        kicker: 'PORÓWNANIE PODEJŚĆ',
        title: 'Wklejanie tekstu kontra Presentation Engine',
        columns: [
          {
            heading: 'Poprzednie podejście',
            subtitle: 'Domyślne pola PowerPoint',
            points: [
              'Monotonny tekst na każdym slajdzie.',
              'Brak wykresów, ikon i hierarchii.',
              'Ryzyko uciętego tekstu i kolizji.',
              'Pozostawione otwarte okna aplikacji.',
            ],
          },
          {
            heading: 'Nowy NEXUS Engine',
            subtitle: 'Zintegrowany pipeline projektowy',
            highlight: true,
            points: [
              'Automatyczny plan wizualny i paleta WCAG.',
              'Wykresy matplotlib i diagramy procesowe.',
              'Obowiązkowy Visual QA i podglądy PNG.',
              'Bezpieczny auto-close z powrotem do NEXUS.',
            ],
          },
        ],
      },
      {
        layout: 'process_diagram',
        kicker: 'PRZEPŁYW PRACY',
        title: 'Od polecenia @computer-use do gotowego pliku',
        steps: [
          { phase: 'Krok 1', title: 'Plan i Struktura', detail: 'Dobór odbiorców, tezy, motywu i układów.' },
          { phase: 'Krok 2', title: 'Budowa Slajdów', detail: 'Precyzyjna siatka 16:9 i wykresy 180 DPI.' },
          { phase: 'Krok 3', title: 'Efekty COM', detail: 'Subtelne przejścia i animacje wejścia.' },
          { phase: 'Krok 4', title: 'Visual QA', detail: 'Inspekcja geometrii i weryfikacja obrazów.' },
        ],
        takeaway: 'Plik zostaje oznaczony jako VERIFIED dopiero po pomyślnej kontroli wszystkich slajdów.',
      },
      {
        layout: 'chart',
        kicker: 'ANALIZA CZASU',
        title: 'Czas przygotowania 6-slajdowej prezentacji',
        chart: {
          type: 'bar',
          title: 'Czas wykonania (minuty)',
          labels: ['Ręcznie', 'Szablon', 'Skrypt', 'NEXUS'],
          values: [55, 24, 10, 1.5],
          unit: ' min',
        },
        insightTitle: 'Główne wnioski',
        insightPoints: [
          'Ponad 90% oszczędności czasu względem pracy ręcznej.',
          'Stała jakość wizualna i czytelny kontrast tekstu.',
          'Automatyczna walidacja braku danych osobowych autora.',
        ],
      },
      {
        layout: 'conclusion',
        kicker: 'PODSUMOWANIE',
        title: 'Gotowe środowisko produkcyjne NEXUS',
        subtitle: 'Spójna architektura łącząca bezpieczeństwo, estetykę i automatyzację.',
        cards: [
          { title: 'App Lifecycle', body: 'Śledzenie PID i bezpieczne zamykanie po zadaniu.' },
          { title: 'Design Engine', body: '12 przemyślanych układów i subtelne efekty.' },
          { title: 'Visual QA', body: 'Prawdziwe podglądy PNG i kontrola geometrii.' },
        ],
        takeaway: 'NEXUS — od planu do zweryfikowanego rezultatu.',
      },
    ],
    effects: {
      enabled: true,
      transition: 'fade',
      transitionDurationSec: 0.45,
      entranceAnimations: 'subtle',
    },
  };

  // TEST 5: Build presentation with 6 distinct layouts + COM effects
  const buildRes = executePresentationTool('presentation_create', { outputPath: outPptx, spec, applyEffects: true }, [TEMP_DIR]);
  const pptxVerify = verifyPptxFile(outPptx, 'Profesjonalne Prezentacje');
  record(
    'TEST 5 BUILD PRESENTATION (6 LAYOUTS + EFFECTS)',
    Boolean(buildRes.ok && !buildRes.verified && pptxVerify.valid && pptxVerify.slideCount === 6),
    `ok=${buildRes.ok} verifiedBeforeQA=${buildRes.verified} slides=${pptxVerify.slideCount} bytes=${existsSync(outPptx) ? 'ok' : 'missing'}`,
  );

  // TEST 6: Inspect + Render PNG previews for Visual QA
  const inspectRes = executePresentationTool('presentation_inspect', { filePath: outPptx }, [TEMP_DIR]);
  const renderRes = executePresentationTool(
    'presentation_render_previews',
    { filePath: outPptx, outputDir: ARTIFACT_PREVIEW_DIR, width: 1280, height: 720 },
    [TEMP_DIR, ARTIFACT_PREVIEW_DIR],
  );
  if (!renderRes.ok) console.log('RENDER DETAIL:', renderRes.error);
  record(
    'TEST 6 INSPECT & RENDER PREVIEWS',
    Boolean(inspectRes.ok && renderRes.ok && (renderRes.images?.length ?? 0) === 6),
    `inspectOk=${inspectRes.ok} previewCount=${renderRes.images?.length ?? 0} dir="${ARTIFACT_PREVIEW_DIR}"`,
  );
  if (!inspectRes.ok) console.log('INSPECT DETAIL:', inspectRes.text);

  // TEST 7: Confirm no orphan PowerPoint process left behind
  await sleep(400);
  const leakedPpt = getPids('POWERPNT');
  record(
    'TEST 7 NO LEAKED POWERPOINT PROCESS',
    leakedPpt.length === 0,
    `remainingPowerPntPids=[${leakedPpt.join(',')}]`,
  );
}

async function runPreExistingPreservationTest() {
  const wordExe = findOfficeExe('WINWORD.EXE');
  if (!wordExe) {
    record('TEST 3 PRE-EXISTING PRESERVATION', false, 'WINWORD.EXE not found');
    return;
  }
  // Launch a "user" Word BEFORE beginTask
  const preUserOut = execFileSync(
    'python',
    ['-c', `
import json, time, subprocess, win32com.client, pythoncom
pythoncom.CoInitialize()
def pids():
    try:
        o = subprocess.check_output(['powershell.exe','-NoProfile','-NonInteractive','-Command','Get-Process WINWORD -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id'], encoding='utf8', timeout=5)
        return {int(x.strip()) for x in o.splitlines() if x.strip().isdigit()}
    except Exception:
        return set()
before = pids()
wd = win32com.client.DispatchEx('Word.Application')
wd.Visible = True
time.sleep(0.5)
after = pids()
new_pids = sorted(after - before)
print(json.dumps({'pid': new_pids[0] if new_pids else None}))
`],
    { encoding: 'utf8', timeout: 20_000, windowsHide: true },
  ).trim();
  const userPid = JSON.parse(preUserOut).pid;
  const taskId = 'live-preserve-user';
  appLifecycleManager.beginTask(taskId);
  const cleanup = await appLifecycleManager.cleanupTaskApps(taskId, 'COMPLETED', { gracefulTimeoutMs: 2000 });
  const stillAlive = userPid ? getPids('WINWORD').includes(userPid) : false;

  record(
    'TEST 3 PRE-EXISTING PRESERVATION',
    Boolean(userPid && stillAlive && cleanup.apps.length === 0),
    `userPid=${userPid} stillAliveAfterCleanup=${stillAlive}`,
  );
  if (userPid) closeWordDocQuietly(userPid);
}

async function runUnsavedDocumentSafetyTest() {
  const wordExe = findOfficeExe('WINWORD.EXE');
  if (!wordExe) {
    record('TEST 4 UNSAVED DOC SAFETY', false, 'WINWORD.EXE not found');
    return;
  }
  const taskId = 'live-unsaved-safety';
  appLifecycleManager.beginTask(taskId);
  const preSnap = appLifecycleManager.snapshotBeforeLaunch(taskId, wordExe);

  const pyOut = execFileSync(
    'python',
    ['-c', `
import json, time, subprocess, win32com.client, pythoncom
pythoncom.CoInitialize()
def pids():
    try:
        o = subprocess.check_output(['powershell.exe','-NoProfile','-NonInteractive','-Command','Get-Process WINWORD -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id'], encoding='utf8', timeout=5)
        return {int(x.strip()) for x in o.splitlines() if x.strip().isdigit()}
    except Exception:
        return set()
before = pids()
wd = win32com.client.DispatchEx('Word.Application')
wd.Visible = True
time.sleep(0.5)
after = pids()
new_pids = sorted(after - before)
doc = wd.Documents.Add()
doc.Content.Text = 'UNSAVED TEST CONTENT - DO NOT CLOSE'
print(json.dumps({'pid': new_pids[0] if new_pids else None}))
`],
    { encoding: 'utf8', timeout: 20_000, windowsHide: true },
  ).trim();
  const unsavedPid = JSON.parse(pyOut).pid;
  appLifecycleManager.recordLaunchAfter(taskId, preSnap, wordExe, pyOut);

  const cleanup = await appLifecycleManager.cleanupTaskApps(taskId, 'COMPLETED', { gracefulTimeoutMs: 3000 });
  const stillAlive = unsavedPid ? getPids('WINWORD').includes(unsavedPid) : false;
  const appRep = cleanup.apps[0];
  record(
    'TEST 4 UNSAVED DOC SAFETY',
    Boolean(appRep && appRep.status === 'left_open' && stillAlive),
    `pid=${unsavedPid} status=${appRep?.status} stillAlive=${stillAlive} reason="${appRep?.closeReason}"`,
  );
  if (unsavedPid) closeWordDocQuietly(unsavedPid);
}

async function main() {
  try {
    await runWordDocTest();
    await runPreExistingPreservationTest();
    await runUnsavedDocumentSafetyTest();
    await runPowerPointTest();
  } finally {
    try { rmSync(TEMP_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} live checks passed.`);
  process.exitCode = failed.length > 0 ? 1 : 0;
}

main();
