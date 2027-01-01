import { getPgRepos, isCloudPostgresActive } from '../../shared/database/cloud/cloudDatabase.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { createDefaultStorageAdapter } from '../media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../media/vault/mediaVaultRepo.ts';
import {
  redactMissionText,
  type PersistentExecutionMode,
  type PersistentMissionRecord,
} from './persistentMissionTypes.ts';

const MODE_LABELS: Record<PersistentExecutionMode, string> = {
  autonomous: 'Autonomiczny (praca bez nadzoru)',
  monitor: 'Tylko obserwacja (read-only)',
  supervised: 'Wymagaj zgody (krok po kroku)',
};

function formatDuration(createdAt: string, endAtIso: string): string {
  const ms = Math.max(0, Date.parse(endAtIso) - Date.parse(createdAt));
  if (!Number.isFinite(ms)) return '—';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec} s`;
  const min = Math.floor(totalSec / 60);
  if (min < 60) return `${min} min ${totalSec % 60} s`;
  const hrs = Math.floor(min / 60);
  return `${hrs} h ${min % 60} min`;
}

function buildSubstantiveSection(mission: PersistentMissionRecord): string[] {
  const outputs = mission.checkpoint.stepOutputs ?? {};
  const plan = mission.checkpoint.plan ?? [];
  const orderedIds = plan.map((s) => s.id).filter((id) => Boolean(outputs[id]?.content?.trim()));
  const extraIds = Object.keys(outputs).filter((id) => !orderedIds.includes(id) && Boolean(outputs[id]?.content?.trim()));
  const allIds = [...orderedIds, ...extraIds];

  if (allIds.length === 0) return [];

  const lastId = allIds[allIds.length - 1];
  const lastOut = outputs[lastId];
  const lines: string[] = ['## Wynik misji', ''];

  if (lastOut && lastOut.content.length >= 250) {
    lines.push(lastOut.content.trim());
    if (allIds.length > 1) {
      lines.push('', '### Szczegóły kroków pośrednich');
      for (const id of allIds.slice(0, -1)) {
        const out = outputs[id];
        lines.push('', `#### ${out.title}`, out.content.trim().slice(0, 1200));
      }
    }
    return lines;
  }

  for (const id of allIds) {
    const out = outputs[id];
    lines.push(`### ${out.title}`, out.content.trim(), '');
  }
  return lines;
}

export function buildMissionFinalReport(mission: PersistentMissionRecord, reason: string): string {
  const cp = mission.checkpoint;
  const plan = cp.plan ?? [];
  const history = cp.history ?? [];
  const lessons = cp.lessonsLearned ?? [];

  const passedSteps = plan.filter((s) => s.status === 'passed');
  const selfCorrectedSteps = plan.filter((s) => s.status === 'passed' && s.selfCorrected);
  const blockedOrWaiting = plan.filter((s) => s.status === 'blocked' || s.status === 'awaiting_approval');
  const codeSteps = plan.filter((s) => s.verificationType === 'code_check' || s.verificationType === 'file_check');
  const runtimeSteps = plan.filter((s) => s.verificationType === 'browser_check' || s.verificationType === 'http_check');

  const modelLabel = cp.lastProvider && cp.lastModelId ? `${cp.lastProvider} / ${cp.lastModelId}` : 'brak wywołania modelu';
  const substantiveLines = buildSubstantiveSection(mission);

  const layer1Lines: string[] = [`- **Model AI:** \`${modelLabel}\``];
  if (cp.layer1Summary) layer1Lines.push(`- ${cp.layer1Summary}`);
  for (const s of codeSteps) {
    layer1Lines.push(`- **${s.title}**: \`${s.status}\`${s.evidence ? ` — ${s.evidence}` : s.lastError ? ` — ${s.lastError}` : ''}`);
  }

  const layer2Lines: string[] = [];
  if (cp.layer2Summary) layer2Lines.push(`- ${cp.layer2Summary}`);
  for (const s of runtimeSteps) {
    layer2Lines.push(`- **${s.title}**: \`${s.status}\`${s.evidence ? ` — ${s.evidence}` : s.lastError ? ` — ${s.lastError}` : ''}`);
  }
  if (layer2Lines.length === 0) {
    layer2Lines.push('- Nie dotyczy — misja bez kroków HTTP/Browser.');
  }

  const passedLines = passedSteps.length > 0
    ? passedSteps.map((s) => `- **${s.title}** (${s.attempts} prób${s.attempts === 1 ? 'a' : 'y'})${s.evidence ? `: ${s.evidence}` : ''}`)
    : history.length > 0
      ? [`- Zarejestrowano ${history.length} obserwacji w trybie ${MODE_LABELS[mission.executionMode]}.`]
      : ['- Brak w pełni zaliczonych kroków z dowodem.'];

  const selfCorrectedLines = selfCorrectedSteps.length > 0
    ? selfCorrectedSteps.map((s) => {
      const priorErr = (cp.errorHistory ?? []).filter((e) => e.stepId === s.id).slice(-1)[0];
      return `- **${s.title}** (zaliczony w próbie #${s.attempts})${priorErr ? ` — naprawiono po błędzie: \`${priorErr.error}\`` : ''}`;
    })
    : ['- Brak — wszystkie zaliczone kroki przeszły w 1. próbie.'];

  const blockedLines = blockedOrWaiting.length > 0
    ? blockedOrWaiting.map((s) => `- **${s.title}** (\`${s.status}\`): ${s.lastError || cp.pendingReason || 'oczekuje na decyzję użytkownika'}`)
    : ['- Brak.'];

  const joinedSubstantive = substantiveLines.join('\n');
  const fenceCount = (joinedSubstantive.match(/^```/gm) ?? []).length;
  const safeSubstantiveLines = fenceCount % 2 === 1 ? [...substantiveLines, '```'] : substantiveLines;

  const lines: string[] = [
    `# Raport końcowy misji: ${mission.title}`,
    '',
    ...(safeSubstantiveLines.length > 0 ? [...safeSubstantiveLines, '', '---', ''] : []),
    '## Podsumowanie wykonania',
    `- **Tryb:** ${MODE_LABELS[mission.executionMode]}`,
    `- **Model AI:** \`${modelLabel}\``,
    `- **Status zakończenia:** ${reason}`,
    `- **Cel:** ${mission.goalPrompt}`,
    ...(mission.targetUrl ? [`- **Źródło:** ${mission.targetUrl}`] : []),
    ...(mission.workspaceBranch ? [`- **Branch roboczy:** \`${mission.workspaceBranch}\``] : []),
    `- **Czas trwania:** ${formatDuration(mission.createdAt, mission.updatedAt)}`,
    `- **Wykonane iteracje:** ${mission.iterationCount} / ${mission.maxIterations}`,
    `- **Zużyte tokeny:** ${mission.tokensUsed} / ${mission.tokenBudget}`,
    '',
    '## Warstwa 1 — Kod i struktura',
    ...layer1Lines,
    '',
    '## Warstwa 2 — Realne użycie (Browser / HTTP / Runtime)',
    ...layer2Lines,
    '',
    '## Warstwa 3 — Podsumowanie dla człowieka (przegląd poranny)',
    '',
    '### Przeszło w 100% z dowodem (passed)',
    ...passedLines,
    '',
    '### Błędy wykryte i naprawione samodzielnie (self-corrected)',
    ...selfCorrectedLines,
    '',
    '### Zablokowane (blocked) lub oczekujące na zgodę (awaiting_approval)',
    ...blockedLines,
    ...(lessons.length > 0
      ? ['', '### Zapamiętane lekcje (lessonsLearned)', ...lessons.map((l) => `- ${l}`)]
      : []),
    '',
    '## Oś czasu wykonania',
    ...(history.length === 0
      ? ['- Brak zapisanych obserwacji.']
      : history.slice(-20).map((h) => `- **#${h.iteration}** (${h.at.slice(11, 19)}${h.provider ? `, ${h.provider}/${h.modelId ?? ''}` : ''}): ${h.summary}`)),
    ...(cp.noChangeStreak && cp.noChangeStreak > 0
      ? [`- Pominięto ${cp.noChangeStreak} powtórnych sprawdzeń bez zmian (ochrona przed spamem).`]
      : []),
  ];

  return redactMissionText(lines.join('\n'));
}

export async function saveMissionReportToVault(
  mission: PersistentMissionRecord,
  reportMarkdown: string,
): Promise<string | null> {
  if (process.env.VITEST && process.env.NEXUS_SAVE_MISSION_VAULT !== '1') return null;
  try {
    const adapter = createDefaultStorageAdapter();
    const safeId = mission.id.replace(/[^a-zA-Z0-9_-]/g, '');
    const filename = `mission-report-${safeId}.md`;
    const relativePath = `documents/${filename}`;
    const stored = await adapter.put(relativePath, Buffer.from(reportMarkdown, 'utf8'), 'text/markdown; charset=utf-8');
    const assetInput = {
      kind: 'document' as const,
      filename,
      mimeType: 'text/markdown',
      sizeBytes: stored.sizeBytes,
      relativePath,
      storageProvider: adapter.provider,
      prompt: redactMissionText(mission.goalPrompt).slice(0, 200),
      agentId: mission.agentId,
      taskId: mission.id,
    };
    const asset = isCloudPostgresActive()
      ? await getPgRepos().mediaVault.create(assetInput)
      : new MediaVaultRepository(getDatabase()).create(assetInput);
    return asset.id;
  } catch {
    return null;
  }
}
