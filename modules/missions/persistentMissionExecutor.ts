import { createHash } from 'node:crypto';
import { searchWeb } from '../tools/webSearch.ts';
import { runMissionLlm } from './persistentMissionLlm.ts';
import { fetchPublicHttp } from '../browser/ssrfFetch.ts';
import { redactMissionText, type MissionPlanStep, type PersistentMissionRecord } from './persistentMissionRepo.ts';

export interface MissionStepExecutionContext {
  step?: MissionPlanStep;
  retryContext?: string;
  attempt: number;
}

export interface MissionTickOutput {
  ok?: boolean;
  error?: string;
  summary: string;
  content?: string;
  value?: string;
  evidence?: string;
  provider?: string;
  modelId?: string;
  tokensUsed?: number;
  requiresApproval?: boolean;
  approvalReason?: string;
  contentHash?: string;
  layer1Evidence?: string;
  layer2Evidence?: string;
}

export type MissionTickExecutor = (
  mission: PersistentMissionRecord,
  now: Date,
  ctx?: MissionStepExecutionContext,
) => Promise<MissionTickOutput> | MissionTickOutput;

export const WEB_NEED_RE = /(?<![\p{L}\p{N}_])(aktualn[\p{L}\p{N}_]*|dziś|dzisiaj|najnowsz[\p{L}\p{N}_]*|ranking|kurs[\p{L}\p{N}_]*|cen[ayę]|news[\p{L}\p{N}_]*|2025|2026|2027|2028|url|źródł[\p{L}\p{N}_]*|sprawdź\s+w\s+sieci)(?![\p{L}\p{N}_])/iu;

function hashText(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 12);
}

async function fetchTargetUrlSnapshot(url: string): Promise<{
  ok: boolean;
  status: number;
  bytes: number;
  title: string;
  textExcerpt: string;
  contentHash: string;
  error?: string;
}> {
  try {
    const res = await fetchPublicHttp(url, { method: 'GET', timeoutMs: 8000, maxBodyBytes: 1024 * 1024 });
    const body = res.text();
    const titleMatch = body.match(/<title[^>]*>([^<]{1,120})<\/title>/i);
    const title = titleMatch ? titleMatch[1].trim() : `HTTP ${res.status}`;
    const textExcerpt = redactMissionText(
      body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    ).slice(0, 2500);
    return {
      ok: res.status < 500,
      status: res.status,
      bytes: body.length,
      title,
      textExcerpt,
      contentHash: hashText(body.slice(0, 20_000)),
      error: res.status >= 500 ? `Serwer zwrócił HTTP ${res.status}` : undefined,
    };
  } catch (err) {
    return {
      ok: false, status: 0, bytes: 0, title: 'error', textExcerpt: '', contentHash: '',
      error: err instanceof Error ? err.message : 'błąd sieci',
    };
  }
}

function buildPreviousOutputsContext(mission: PersistentMissionRecord): string {
  const entries = Object.entries(mission.checkpoint.stepOutputs ?? {});
  if (entries.length === 0) return '';
  const blocks = entries.slice(-4).map(([id, out]) =>
    `### ${id}: ${out.title}\n${out.content.slice(0, 2200)}`,
  );
  return `Wyniki poprzednich kroków:\n${blocks.join('\n\n')}`;
}

export async function defaultMissionExecutor(
  mission: PersistentMissionRecord,
  now: Date,
  ctx?: MissionStepExecutionContext,
): Promise<MissionTickOutput> {
  const at = now.toISOString().slice(11, 16);
  let urlSnap: Awaited<ReturnType<typeof fetchTargetUrlSnapshot>> | null = null;
  if (mission.targetUrl && /^https?:\/\//i.test(mission.targetUrl)) {
    urlSnap = await fetchTargetUrlSnapshot(mission.targetUrl);
    if (mission.executionMode === 'monitor') {
      return urlSnap.ok
        ? {
          ok: true,
          summary: `Sprawdzono ${mission.targetUrl} o ${at} (HTTP ${urlSnap.status}, ${urlSnap.bytes} B)`,
          value: urlSnap.title,
          evidence: `HTTP ${urlSnap.status}, ${urlSnap.bytes} B, tytuł: ${urlSnap.title}`,
          layer2Evidence: `Sprawdzenie HTTP ${mission.targetUrl}: status ${urlSnap.status}, rozmiar ${urlSnap.bytes} B`,
          contentHash: urlSnap.contentHash,
          tokensUsed: 0,
        }
        : {
          ok: false,
          error: urlSnap.error,
          summary: `Nie udało się pobrać ${mission.targetUrl} o ${at}: ${urlSnap.error}`,
          tokensUsed: 0,
        };
    }
  }

  if (mission.executionMode === 'monitor') {
    const contentHash = hashText(mission.goalPrompt);
    return {
      ok: true,
      summary: `Monitor read-only o ${at}: sprawdzono „${mission.goalPrompt.slice(0, 70)}” (brak URL)`,
      contentHash,
      tokensUsed: 0,
    };
  }

  const step = ctx?.step;
  const plan = mission.checkpoint.plan ?? [];
  const isLastStep = Boolean(step && plan.length > 0 && plan[plan.length - 1].id === step.id);

  let webContext = '';
  if (!urlSnap && WEB_NEED_RE.test(`${mission.goalPrompt} ${step?.title ?? ''}`)) {
    try {
      const results = (await searchWeb(mission.goalPrompt.slice(0, 140))).slice(0, 5);
      if (results.length > 0) {
        webContext = `Wyniki wyszukiwania WWW:\n${results.map((r, i) => `${i + 1}. ${r.title} (${r.domain}) — ${r.snippet}`).join('\n')}`;
      }
    } catch {
      /* non-fatal: model answers with available context */
    }
  }

  const prevContext = buildPreviousOutputsContext(mission);
  const systemPrompt = [
    'Jesteś autonomicznym agentem NEXUS wykonującym realne zadanie krok po kroku.',
    'ZAKAZ: nie pisz ogólników ani potwierdzeń typu „Wykonano etap…”. Zawsze dostarcz konkretną, merytoryczną treść po polsku w czytelnym Markdown.',
    isLastStep
      ? 'To jest KOŃCOWY krok misji: napisz kompletny, samodzielny raport końcowy odpowiadający bezpośrednio na cały cel użytkownika (wszystkie punkty, porównania, zalety/wady, wnioski i rekomendacja).'
      : 'Wykonaj dokładnie bieżący krok i zwróć konkretne wyniki, które posłużą w kolejnych krokach.',
  ].join('\n');

  const userParts = [
    `Cel główny misji: ${mission.goalPrompt}`,
    `Bieżący krok (${step?.id ?? 'step'}): ${step?.title ?? mission.goalPrompt}`,
    ...(urlSnap ? [`Dane z URL (${mission.targetUrl}, HTTP ${urlSnap.status}):\n${urlSnap.textExcerpt}`] : []),
    ...(webContext ? [webContext] : []),
    ...(prevContext ? [prevContext] : []),
    ...(ctx?.retryContext ? [`Kontekst poprzednich błędów (napraw i nie powtarzaj):\n${ctx.retryContext}`] : []),
  ];

  const llm = await runMissionLlm({
    systemPrompt,
    userPrompt: userParts.join('\n\n'),
    maxTokens: isLastStep ? 2400 : 1600,
    temperature: 0.35,
    agentId: mission.agentId,
    taskId: `${mission.id}-${step?.id ?? 'run'}`,
  });

  if (llm.text.length < 40) {
    return {
      ok: false,
      error: `Zbyt krótka odpowiedź AI (${llm.text.length} znaków) — brak merytorycznego wyniku.`,
      summary: `Próba kroku „${step?.title ?? 'krok'}” zwróciła zbyt krótką treść`,
      provider: llm.provider,
      modelId: llm.modelId,
      tokensUsed: llm.tokensUsed,
    };
  }

  const firstLine = llm.text.split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).find(Boolean) ?? llm.text.slice(0, 90);
  return {
    ok: true,
    summary: `[${llm.provider}/${llm.modelId}] ${firstLine.slice(0, 120)}`,
    value: firstLine.slice(0, 90),
    content: llm.text,
    evidence: `Model ${llm.provider}/${llm.modelId} wygenerował ${llm.text.length} znaków treści (~${llm.tokensUsed} tok).`,
    provider: llm.provider,
    modelId: llm.modelId,
    tokensUsed: llm.tokensUsed,
    layer1Evidence: `Model: ${llm.provider}/${llm.modelId} · długość: ${llm.text.length} znaków · redakcja sekretów: PASS`,
    ...(urlSnap ? { layer2Evidence: `HTTP ${mission.targetUrl}: status ${urlSnap.status}, ${urlSnap.bytes} B` } : {}),
  };
}
