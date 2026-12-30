import type { DatabaseSync } from 'node:sqlite';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { emitTransientEvent } from '../../shared/event-hub/eventHub.ts';
import { WorkflowGraphManager } from '../workflows/workflowGraphManager.ts';
import { WorkflowRepository } from '../workflows/workflowRepo.ts';
import { runWorkflowDagWaves } from '../workflows/workflowDagRunner.ts';
import { runWorkflowTemplate } from '../workflows/workflowRunner.ts';

export type LiveWorkflowIntent =
  | { kind: 'list' }
  | { kind: 'run'; workflowQuery: string; topic?: string };

export interface LiveWorkflowExecutionResult {
  ok: boolean;
  action: 'list' | 'run' | 'not_found' | 'blocked';
  workflowId?: string;
  workflowName?: string;
  stepCount?: number;
  runId?: string;
  status?: string;
  spokenReply: string;
  summary: string;
}

const PL_MAP: Record<string, string> = {
  ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z',
};

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (ch) => PL_MAP[ch] ?? ch)
    .replace(/[.,!?;:"'„”()[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const LIST_PATTERNS = [
  /^(?:jakie|pokaz|wyswietl|wymien|lista|podaj)(?:\s+mam|\s+sa|\s+moje|\s+wszystkie|\s+dostepne)*\s+(?:workflowy|workflow|przeplywy|przeplywow|automatyzacje|automatyzacji)(?:\s+moge\s+(?:uruchomic|odpalic|wlaczyc))?$/,
  /^(?:co|ktore)\s+(?:workflowy|przeplywy|automatyzacje)\s+(?:moge\s+(?:uruchomic|odpalic|wlaczyc)|mam)$/,
];

const RUN_PREFIX_RE = /^(?:odpal|uruchom|wlacz|startuj|zrob|pusc)\s+(?:mi\s+)?(?:workflow|przeplyw|automatyzacje|automatyzacja)\s+(.+)$/;
const TOPIC_SPLIT_RE = /^(.+?)\s+(?:na temat|z tematem|temat|o)\s+(.+)$/;

export function parseLiveWorkflowIntent(utterance: string): LiveWorkflowIntent | null {
  const cleanedRaw = utterance.trim().replace(/[.!?]+$/g, '').trim();
  if (!cleanedRaw || cleanedRaw.length > 200) return null;
  const norm = normalizeText(cleanedRaw);
  if (!norm) return null;

  for (const re of LIST_PATTERNS) {
    if (re.test(norm)) return { kind: 'list' };
  }

  const runMatch = norm.match(RUN_PREFIX_RE);
  if (!runMatch) return null;

  // Recover original casing from raw text after the keyword
  const rawAfter = cleanedRaw
    .replace(/^(?:odpal|uruchom|włącz|wlacz|startuj|zrób|zrob|puść|pusc)\s+(?:mi\s+)?(?:workflow|przepływ|przeplyw|automatyzację|automatyzacje|automatyzacja)\s+/i, '')
    .trim();

  const rawTopicMatch = rawAfter.match(/^(.+?)\s+(?:na\s+temat|z\s+tematem|temat|o)\s+(.+)$/i);
  if (rawTopicMatch) {
    const workflowQuery = rawTopicMatch[1].trim();
    const topic = rawTopicMatch[2].trim();
    if (workflowQuery) return { kind: 'run', workflowQuery, ...(topic ? { topic } : {}) };
  }

  const normTopicMatch = runMatch[1].match(TOPIC_SPLIT_RE);
  if (normTopicMatch) {
    return { kind: 'run', workflowQuery: normTopicMatch[1].trim(), topic: normTopicMatch[2].trim() };
  }

  return { kind: 'run', workflowQuery: rawAfter || runMatch[1].trim() };
}

interface CandidateWorkflow {
  source: 'graph' | 'template';
  id: string;
  name: string;
  normName: string;
  stepCount: number;
}

function listAllCandidates(db: DatabaseSync): CandidateWorkflow[] {
  const out: CandidateWorkflow[] = [];
  const mgr = new WorkflowGraphManager(db);
  for (const wf of mgr.listWorkflows()) {
    out.push({
      source: 'graph',
      id: wf.id,
      name: wf.name,
      normName: normalizeText(wf.name),
      stepCount: wf.nodes.length,
    });
  }
  const repo = new WorkflowRepository(db);
  for (const tpl of repo.list()) {
    out.push({
      source: 'template',
      id: tpl.id,
      name: tpl.name,
      normName: normalizeText(tpl.name),
      stepCount: tpl.steps.length,
    });
  }
  return out;
}

function findBestMatch(candidates: CandidateWorkflow[], query: string): CandidateWorkflow | null {
  const nq = normalizeText(query);
  if (!nq) return null;

  const exact = candidates.find((c) => c.normName === nq);
  if (exact) return exact;

  const sub = candidates.find((c) => c.normName.includes(nq) || nq.includes(c.normName));
  if (sub) return sub;

  const qTokens = nq.split(' ').filter((t) => t.length >= 2);
  let best: { item: CandidateWorkflow; score: number } | null = null;
  for (const c of candidates) {
    const score = qTokens.filter((t) => c.normName.includes(t)).length;
    if (score > 0 && (!best || score > best.score)) best = { item: c, score };
  }
  return best?.item ?? null;
}

export async function executeLiveWorkflowIntent(
  db: DatabaseSync,
  intent: LiveWorkflowIntent,
  signal?: AbortSignal,
): Promise<LiveWorkflowExecutionResult> {
  if (killSwitch.isStopped()) {
    const spoken = 'Emergency Stop jest aktywny — nie uruchamiam przepływu.';
    return { ok: false, action: 'blocked', spokenReply: spoken, summary: spoken };
  }

  const candidates = listAllCandidates(db);

  if (intent.kind === 'list') {
    if (candidates.length === 0) {
      const spoken = 'Nie masz jeszcze żadnych zapisanych workflowów.';
      return { ok: true, action: 'list', spokenReply: spoken, summary: spoken };
    }
    const names = candidates.slice(0, 5).map((c) => c.name).join(', ');
    const extra = candidates.length > 5 ? ` i ${candidates.length - 5} innych` : '';
    const spoken = `Dostępne workflowy (${candidates.length}): ${names}${extra}.`;
    return { ok: true, action: 'list', spokenReply: spoken, summary: spoken };
  }

  const match = findBestMatch(candidates, intent.workflowQuery);
  if (!match) {
    const sample = candidates.slice(0, 5).map((c) => c.name).join(', ');
    const spoken = sample
      ? `Nie znalazłem przepływu "${intent.workflowQuery}". Dostępne: ${sample}.`
      : `Nie znalazłem przepływu "${intent.workflowQuery}". Brak zapisanych workflowów.`;
    return { ok: false, action: 'not_found', spokenReply: spoken, summary: spoken };
  }

  const vars: Record<string, string> = intent.topic ? { topic: intent.topic } : {};
  let runId = '';
  let status = 'started';

  if (match.source === 'graph') {
    const wf = new WorkflowGraphManager(db).getWorkflow(match.id)!;
    const res = await runWorkflowDagWaves({
      db,
      workflowId: wf.id,
      nodes: wf.nodes,
      connections: wf.connections,
      variables: vars,
      signal,
    });
    runId = res.runId;
    status = res.status;
  } else {
    const res = runWorkflowTemplate(db, match.id, vars);
    runId = res.planId;
    status = 'started';
  }

  try {
    emitTransientEvent({
      type: 'task.progress',
      taskId: runId,
      agentId: 'nexus-live',
      summary: `LIVE uruchomił przepływ "${match.name}" (${match.stepCount} kroków)`,
    });
  } catch {
    // Non-fatal in isolated tests
  }

  const spoken = `Uruchomiłem przepływ '${match.name}' (${match.stepCount} kroków). Dam znać, gdy zakończy.`;
  return {
    ok: status !== 'failed',
    action: 'run',
    workflowId: match.id,
    workflowName: match.name,
    stepCount: match.stepCount,
    runId,
    status,
    spokenReply: spoken,
    summary: spoken,
  };
}
