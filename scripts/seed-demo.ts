import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { initDatabase, getDatabase } from '../shared/database/db/connection.ts';
import { generateArtifact } from '../modules/artifacts/artifactService.ts';
import {
  DEMO_BOTS,
  DEMO_CHAT_MESSAGES,
  DEMO_MISSION,
  DEMO_SCHEDULES,
  DEMO_STUDY_GUIDE,
  DEMO_WORKFLOWS,
} from './demoData.ts';

export interface SeedDemoResult {
  dbPath: string;
  dataDir: string;
  mediaDir: string;
  artifactsDir: string;
  counts: {
    bots: number;
    messages: number;
    workflows: number;
    missions: number;
    schedules: number;
    studyGuides: number;
    artifacts: number;
  };
}

function assertNotProductionDb(resolvedDbPath: string): void {
  const prodDb = path.resolve(process.cwd(), 'data', 'nexus.db').toLowerCase();
  const target = path.resolve(resolvedDbPath).toLowerCase();
  if (target === prodDb) {
    throw new Error(`HARD GUARD: Refusing to seed demo data into production database (${prodDb}).`);
  }
}

function registerDemoAsset(opts: {
  id: string;
  kind: 'document' | 'other';
  filename: string;
  mimeType: string;
  filePath: string;
  mediaDir: string;
  prompt: string;
  now: string;
}): void {
  const db = getDatabase();
  const destPath = path.join(opts.mediaDir, opts.filename);
  copyFileSync(opts.filePath, destPath);
  const sizeBytes = statSync(destPath).size;
  db.prepare(
    `INSERT OR REPLACE INTO media_assets (
      id, kind, filename, mime_type, size_bytes, relative_path, storage_provider,
      pinned, prompt, provider, agent_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'local', 1, ?, 'demo-seed', 'demo-bot-docs', ?)`,
  ).run(opts.id, opts.kind, opts.filename, opts.mimeType, sizeBytes, opts.filename, opts.prompt, opts.now);
}

export async function seedDemo(options?: {
  dataDir?: string;
  dbPath?: string;
  skipArtifacts?: boolean;
}): Promise<SeedDemoResult> {
  const dataDir = path.resolve(options?.dataDir ?? path.join(process.cwd(), 'data', 'demo'));
  const dbPath = path.resolve(options?.dbPath ?? path.join(dataDir, 'nexus-demo.db'));
  const mediaDir = path.join(dataDir, 'media');
  const artifactsDir = path.join(dataDir, 'artifacts');

  assertNotProductionDb(dbPath);

  mkdirSync(dataDir, { recursive: true });
  mkdirSync(mediaDir, { recursive: true });
  mkdirSync(artifactsDir, { recursive: true });

  process.env.NEXUS_DEMO_MODE = 'true';
  process.env.NEXUS_DATA_DIR = dataDir;
  process.env.NEXUS_DB_PATH = dbPath;
  process.env.NEXUS_MEDIA_DIR = mediaDir;

  initDatabase(dbPath);
  const db = getDatabase();
  const now = new Date().toISOString();

  // 1. Bots (agents + agent_configs)
  for (const bot of DEMO_BOTS) {
    db.prepare(
      `INSERT OR REPLACE INTO agents (
        id, name, description, category, icon, color, status, pinned, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'Ready', 1, ?, ?)`,
    ).run(
      bot.id, bot.name, `${bot.roleTitle} — ${bot.description}`, 'Demo',
      bot.avatarEmoji, bot.color, now, now,
    );
    db.prepare(
      `INSERT OR REPLACE INTO agent_configs (
        agent_id, instructions, router_mode, primary_provider, primary_model_id,
        fallbacks_json, free_pool_ids_json, use_openrouter_free_auto, temperature, max_tokens
      ) VALUES (?, ?, 'manual', ?, ?, '[]', '[]', 0, 0.7, 2048)`,
    ).run(bot.id, bot.systemPrompt, bot.primaryProvider, bot.primaryModelId);
  }

  // 2. Chat threads & messages
  DEMO_CHAT_MESSAGES.forEach((m, idx) => {
    db.prepare(
      `INSERT OR REPLACE INTO chat_messages (
        id, agent_id, chat_key, seq, role, content, provider, model_id,
        error, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'completed', ?)`,
    ).run(m.id, m.agentId, m.chatKey, idx + 1, m.role, m.content, m.provider ?? null, m.modelId ?? null, now);
  });

  // 3. Workflows
  for (const wf of DEMO_WORKFLOWS) {
    db.prepare(
      `INSERT OR REPLACE INTO workflows (
        id, name, version, revision_hash, nodes_json, connections_json, created_at, updated_at
      ) VALUES (?, ?, 1, 'demo-seed-v1', ?, ?, ?, ?)`,
    ).run(wf.id, wf.name, JSON.stringify(wf.nodes), JSON.stringify(wf.connections), now, now);
  }

  // 4. Completed Persistent Mission
  const endsAt = new Date(Date.now() + 3_600_000).toISOString();
  db.prepare(
    `INSERT OR REPLACE INTO persistent_missions (
      id, title, goal_prompt, target_url, agent_id, execution_mode, workspace_branch,
      report_asset_id, status, interval_minutes, ends_at, max_iterations, token_budget,
      iteration_count, tokens_used, safe_mode, checkpoint_json, last_run_at, next_run_at,
      final_report, created_at, updated_at
    ) VALUES (?, ?, ?, NULL, ?, ?, 'demo/q4-onboarding', NULL, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
  ).run(
    DEMO_MISSION.id, DEMO_MISSION.title, DEMO_MISSION.goalPrompt, DEMO_MISSION.agentId,
    DEMO_MISSION.executionMode, DEMO_MISSION.status, DEMO_MISSION.intervalMinutes, endsAt,
    DEMO_MISSION.maxIterations, DEMO_MISSION.tokenBudget, DEMO_MISSION.iterationCount,
    DEMO_MISSION.tokensUsed, JSON.stringify({ phase: 'completed', stepsCompleted: 4 }),
    now, endsAt, DEMO_MISSION.finalReport, now, now,
  );

  // 5. Scheduled tasks (triggers + schedules)
  const nextRun = new Date(Date.now() + 86_400_000).toISOString();
  for (const s of DEMO_SCHEDULES) {
    db.prepare(
      `INSERT OR REPLACE INTO triggers (
        id, name, kind, event_type, target_agent_id, prompt_template,
        enabled, rate_limit_per_min, priority, created_at, updated_at
      ) VALUES (?, ?, 'schedule', 'schedule.tick', ?, ?, 1, 10, 0, ?, ?)`,
    ).run(s.triggerId, s.name, s.targetAgentId, s.promptTemplate, now, now);
    db.prepare(
      `INSERT OR REPLACE INTO schedules (
        id, trigger_id, cron_expr, timezone, enabled, next_run_at, last_run_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 1, ?, NULL, ?, ?)`,
    ).run(s.scheduleId, s.triggerId, s.cronExpr, s.timezone, nextRun, now, now);
  }

  // 6. Learning Studio study guide
  db.prepare(
    `INSERT OR REPLACE INTO learning_study_guides (
      id, title, topic, markdown, source_quiz_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, NULL, ?, ?)`,
  ).run(
    DEMO_STUDY_GUIDE.id, DEMO_STUDY_GUIDE.title, DEMO_STUDY_GUIDE.topic,
    DEMO_STUDY_GUIDE.markdown, now, now,
  );

  // 7. Three real demo artifacts registered in Demo Media Vault
  let artifactsCount = 0;
  if (!options?.skipArtifacts) {
    const pdfPath = path.join(artifactsDir, 'demo-raport-q4.pdf');
    const htmlPath = path.join(artifactsDir, 'demo-kalkulator-roi.html');
    const docxPath = path.join(artifactsDir, 'demo-plan-wdrozenia.docx');

    const pdfRes = await generateArtifact(
      {
        topic: 'Raport wydajności zespołu Q4',
        format: 'pdf',
        title: 'Raport Q4 — Automatyzacja procesów B2B',
        subtitle: 'Syntetyczne wyniki pilotażu oraz plan działań na kolejny kwartał',
        theme: 'midnight_cobalt',
        language: 'pl',
        targetPages: 2,
        outputPath: pdfPath,
        kpis: [
          { label: 'Oszczędność czasu', value: '34%', delta: '+9 pp' },
          { label: 'Czas wdrożenia', value: '4,7 dnia', delta: '-32%' },
        ],
        sections: [
          { title: 'Podsumowanie pilotażu', text: 'Automatyzacja walidacji danych i raportowania skróciła czas onboardingu o ponad 30% przy zachowaniu pełnej kontroli jakości.' },
          { title: 'Największe dźwignie efektywności', items: ['Automatyczny checklist uprawnień przed startem', 'Szablony raportów PDF i DOCX z polskimi znakami', 'Cykliczne przeglądy KPI w harmonogramie'] },
          { title: 'Rekomendacje na Q1', text: 'Rozszerzyć pilotaż na kolejne 15 zespołów oraz wdrożyć alerty budżetowe dla wywołań modeli AI.' },
        ],
      },
      { approvedDirs: [artifactsDir] },
    );
    if (pdfRes.ok && pdfRes.path) {
      registerDemoAsset({
        id: 'demo-asset-pdf', kind: 'document', filename: path.basename(pdfRes.path),
        mimeType: 'application/pdf', filePath: pdfRes.path, mediaDir,
        prompt: 'Raport wydajności zespołu Q4 (PDF)', now,
      });
      artifactsCount += 1;
    } else {
      console.warn('[seed-demo] PDF artifact failed:', pdfRes.error);
    }

    const htmlRes = await generateArtifact(
      {
        topic: 'Interaktywny kalkulator ROI automatyzacji',
        format: 'html',
        title: 'Kalkulator ROI — Automatyzacja AI',
        subtitle: 'Oszacuj miesięczne oszczędności zespołu w kilka sekund',
        theme: 'emerald_modern',
        language: 'pl',
        outputPath: htmlPath,
        kpis: [
          { label: 'Próg zwrotu', value: '2,1 mies.' },
          { label: 'Oszczędność roczna', value: '144 tys. PLN' },
        ],
        sections: [
          { title: 'Założenia modelu kalkulacji', text: 'Model uwzględnia liczbę osób w zespole, średnią liczbę zaoszczędzonych godzin tygodniowo oraz koszt roboczogodziny.' },
          { title: 'Scenariusz bazowy', items: ['Zespół: 8 osób', 'Oszczędność: 3 godz. / os. tygodniowo', 'Stawka: 125 PLN / godz. → 12 000 PLN miesięcznie'] },
        ],
      },
      { approvedDirs: [artifactsDir] },
    );
    if (htmlRes.ok && htmlRes.path) {
      registerDemoAsset({
        id: 'demo-asset-html', kind: 'document', filename: path.basename(htmlRes.path),
        mimeType: 'text/html', filePath: htmlRes.path, mediaDir,
        prompt: 'Interaktywny kalkulator ROI (HTML)', now,
      });
      artifactsCount += 1;
    } else {
      console.warn('[seed-demo] HTML artifact failed:', htmlRes.error);
    }

    const docxRes = await generateArtifact(
      {
        topic: 'Plan wdrożenia onboardingu B2B',
        format: 'docx',
        title: 'Plan wdrożenia Q4–Q1',
        subtitle: 'Operacyjny dokument wdrożeniowy dla zespołu produktowego',
        theme: 'nordic_clean',
        language: 'pl',
        outputPath: docxPath,
        sections: [
          { title: 'Etap 1: Walidacja wejścia', text: 'Automatyczne sprawdzenie plików źródłowych oraz kompletności danych klienta przed startem projektu.' },
          { title: 'Etap 2: Szablonowa konfiguracja', text: 'Uruchomienie gotowych workflow oraz przekazanie zestawu materiałów szkoleniowych w Learning Studio.' },
        ],
      },
      { approvedDirs: [artifactsDir] },
    );
    if (docxRes.ok && docxRes.path) {
      registerDemoAsset({
        id: 'demo-asset-docx', kind: 'document',
        filename: path.basename(docxRes.path),
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        filePath: docxRes.path, mediaDir,
        prompt: 'Plan wdrożenia onboardingu B2B (DOCX)', now,
      });
      artifactsCount += 1;
    } else {
      console.warn('[seed-demo] DOCX artifact failed:', docxRes.error);
    }
  }

  return {
    dbPath,
    dataDir,
    mediaDir,
    artifactsDir,
    counts: {
      bots: DEMO_BOTS.length,
      messages: DEMO_CHAT_MESSAGES.length,
      workflows: DEMO_WORKFLOWS.length,
      missions: 1,
      schedules: DEMO_SCHEDULES.length,
      studyGuides: 1,
      artifacts: artifactsCount,
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  seedDemo()
    .then((res) => {
      console.log('DEMO_SEED_OK', JSON.stringify(res, null, 2));
    })
    .catch((err) => {
      console.error('DEMO_SEED_FAILED:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
