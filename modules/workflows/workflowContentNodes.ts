import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { WorkflowNode } from '../../shared/contracts/workflowTypes.ts';
import { emitTransientEvent } from '../../shared/event-hub/eventHub.ts';
import { executeDocumentTool } from '../documents/documentService.ts';
import { executePresentationTool } from '../presentations/presentationService.ts';
import { LearningRepository } from '../learning/learningRepo.ts';
import type { QuizQuestion } from '../learning/learningTypes.ts';
import { MediaVaultRepository } from '../media/vault/mediaVaultRepo.ts';
import { transliteratePolish } from '../media/vault/mediaStorageAdapter.ts';
import { markdownToDocSpec, stripToolCallJson } from './markdownToDocSpec.ts';
import { buildDefaultHedgeCandidates, runHedgedRouterText } from './workflowContentLlm.ts';
import { resolveWorkflowTemplate, type ExpressionContext } from './workflowExpressionResolver.ts';

export interface ContentNodeResult {
  ok: boolean;
  output: unknown;
  json?: unknown;
  costEstimate?: number;
  error?: string;
}

function extractJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function generateJsonHedged(
  prompt: string,
  systemPrompt: string,
  opts?: { signal?: AbortSignal; timeoutMs?: number; skipFirst?: boolean },
): Promise<{ ok: true; data: Record<string, unknown>; raw: string } | { ok: false; error: string }> {
  const allCandidates = buildDefaultHedgeCandidates();
  const candidates = opts?.skipFirst && allCandidates.length > 1 ? allCandidates.slice(1) : allCandidates;
  const res = await runHedgedRouterText({
    botId: 'workflow-content',
    botName: 'Workflow Content Node',
    systemPrompt,
    userPrompt: prompt,
    temperature: 0.3,
    maxTokens: 4096,
    effort: 'low',
    candidates,
    timeoutMs: opts?.timeoutMs ?? 20_000,
    hedgeDelayMs: 4500,
    signal: opts?.signal,
  });
  if (!res.ok) return res;
  const data = extractJson(res.text);
  if (!data) return { ok: false, error: 'Model nie zwrócił poprawnego obiektu JSON.' };
  return { ok: true, data, raw: res.text };
}

function getWorkflowOutputDir(): string {
  const dir = path.resolve(process.cwd(), 'data', 'media', 'workflow-outputs');
  mkdirSync(dir, { recursive: true });
  return dir;
}

function stringifyUpstream(inputs: Record<string, unknown>): string {
  const val = inputs.input ?? inputs.text ?? inputs;
  const raw = typeof val === 'string' ? val : (() => { try { return JSON.stringify(val, null, 2); } catch { return String(val); } })();
  return stripToolCallJson(raw).slice(0, 8000);
}

function safeDocBase(raw: string, fallback: string): string {
  return transliteratePolish(raw || fallback).replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 48) || fallback;
}

export async function executeDocumentWorkflowNode(opts: {
  node: WorkflowNode; inputs: Record<string, unknown>; exprCtx: ExpressionContext; db: DatabaseSync; signal?: AbortSignal;
}): Promise<ContentNodeResult> {
  const { node, inputs, exprCtx, db, signal } = opts;
  const cfg = (node.data?.config ?? {}) as Record<string, unknown>;
  const rawFmt = String(cfg.docFormat ?? cfg.format ?? 'pdf').toLowerCase().replace(/^\./, '');
  const format = rawFmt === 'docx' || rawFmt === 'xlsx' ? rawFmt : 'pdf';
  const theme = String(cfg.docTheme ?? cfg.theme ?? 'executive_navy');
  const prompt = resolveWorkflowTemplate(String(cfg.prompt ?? inputs.prompt ?? node.title ?? 'Raport'), exprCtx);
  const upstream = stringifyUpstream(inputs);

  let docSpec: Record<string, unknown> | null = null;
  let usedFallback: 'direct_markdown' | undefined;
  let warning: string | undefined;

  const llm = await generateJsonHedged(
    `Zadanie: ${prompt}\n\nDane wejściowe:\n${upstream}\n\nFormat: ${format}, motyw: ${theme}.`,
    'Zwróć wyłącznie czysty JSON dokumentu: {"title": string, "subtitle": string, "summary": string, "headings": string[], "paragraphs": string[], "bullets": string[], "sections": [{"type":"heading"|"paragraph"|"bullets","text"?:string,"items"?:string[]}]} . Treść merytoryczna po polsku, bez zmyślonych linków.',
    { signal, timeoutMs: 20_000 },
  );
  if (llm.ok) {
    docSpec = llm.data;
  } else {
    const sourceText =
      upstream.trim().length >= 40
        ? upstream
        : upstream.trim() && upstream.trim() !== '{}'
          ? upstream
          : prompt.trim() || String(node.title ?? 'Raport');
    const parsed = markdownToDocSpec(sourceText, String(node.title ?? 'Raport'));
    docSpec = parsed as unknown as Record<string, unknown>;
    usedFallback = 'direct_markdown';
    warning = `Wygenerowano deterministycznie z tekstu (providerzy LLM niedostępni: ${llm.error}).`;
  }

  const outDir = getWorkflowOutputDir();
  const fileName = `${safeDocBase(String(docSpec.title ?? node.title ?? 'document'), 'document')}_${Date.now()}.${format}`;
  const filePath = path.join(outDir, fileName);

  const toolRes = await executeDocumentTool(
    'doc_create',
    {
      path: filePath,
      overwrite: true,
      title: String(docSpec.title ?? node.title),
      theme,
      headings: Array.isArray(docSpec.headings) ? docSpec.headings : undefined,
      paragraphs: Array.isArray(docSpec.paragraphs) ? docSpec.paragraphs : undefined,
      bullets: Array.isArray(docSpec.bullets) ? docSpec.bullets : undefined,
      sections: Array.isArray(docSpec.sections) ? docSpec.sections : undefined,
    },
    { approvedDirs: [outDir], signal },
  );
  if (!toolRes.ok) return { ok: false, output: null, error: toolRes.error || 'doc_create failed' };

  const mimeMap: Record<string, string> = {
    pdf: 'application/pdf',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
  const sizeBytes = (() => { try { return statSync(filePath).size; } catch { return 0; } })();
  const vault = new MediaVaultRepository(db);
  const asset = vault.create({
    kind: 'document',
    filename: fileName,
    mimeType: mimeMap[format] ?? 'application/octet-stream',
    sizeBytes,
    relativePath: path.posix.join('workflow-outputs', fileName),
    storageProvider: 'local',
    prompt,
    provider: usedFallback ?? 'workflow-engine',
  });

  const out = {
    ok: true, path: filePath, format, theme,
    summary: String(docSpec.summary ?? docSpec.title ?? node.title),
    assetId: asset.id,
    ...(usedFallback ? { usedFallback, warning } : {}),
  };
  return { ok: true, output: out, json: out, costEstimate: usedFallback ? 0 : 0.002 };
}

function parseQuizQuestions(data: Record<string, unknown>): QuizQuestion[] {
  const rawQs = Array.isArray(data.questions) ? data.questions : [];
  return rawQs
    .filter((q): q is Record<string, unknown> => Boolean(q && typeof q === 'object'))
    .map((q, i) => {
      const options = Array.isArray(q.options) ? q.options.map(String).filter(Boolean).slice(0, 4) : ['A', 'B', 'C', 'D'];
      const correctIdx = Math.min(Math.max(0, options.length - 1), Math.max(0, Number(q.correctIndex ?? 0)));
      const correctAnswer =
        q.correctAnswer !== undefined && q.correctAnswer !== null
          ? (typeof q.correctAnswer === 'boolean' || Array.isArray(q.correctAnswer) ? q.correctAnswer : String(q.correctAnswer))
          : (options[correctIdx] ?? options[0] ?? '');
      return {
        id: String(q.id ?? `q-${i + 1}`),
        type: 'single' as const,
        prompt: String(q.prompt ?? q.question ?? '').trim(),
        options,
        correctAnswer,
        explanation: q.explanation ? String(q.explanation) : undefined,
        topic: q.topic ? String(q.topic) : undefined,
      };
    })
    .filter((q) => q.prompt.length > 0 && (q.options?.length ?? 0) >= 2 && String(q.correctAnswer ?? '').trim().length > 0);
}

export async function executeQuizWorkflowNode(opts: {
  node: WorkflowNode; inputs: Record<string, unknown>; exprCtx: ExpressionContext; db: DatabaseSync; signal?: AbortSignal;
}): Promise<ContentNodeResult> {
  const { node, inputs, exprCtx, db, signal } = opts;
  const cfg = (node.data?.config ?? {}) as Record<string, unknown>;
  const nodeType = String((node.data as { type?: string } | undefined)?.type ?? node.type).toLowerCase();
  const rawKind = String(cfg.quizType ?? cfg.kind ?? cfg.mode ?? (nodeType === 'flashcards' ? 'flashcards' : 'quiz')).toLowerCase();
  const kind: 'quiz' | 'flashcards' = rawKind === 'flashcards' || rawKind === 'fiszki' ? 'flashcards' : 'quiz';
  const prompt = resolveWorkflowTemplate(String(cfg.prompt ?? inputs.prompt ?? node.title ?? 'Materiał do nauki'), exprCtx);
  const upstream = stringifyUpstream(inputs);
  const learning = new LearningRepository(db);

  if (kind === 'flashcards') {
    const sys = 'Zwróć wyłącznie czysty JSON talii fiszek: {"title": string, "description": string, "cards": [{"front": string, "back": string, "hint"?: string}]}. Wygeneruj 5–8 konkretnych fiszek po polsku.';
    let llm = await generateJsonHedged(`Temat: ${prompt}\n\nMateriał źródłowy:\n${upstream}`, sys, { signal });
    if (!llm.ok) llm = await generateJsonHedged(`Temat: ${prompt}\n\nMateriał źródłowy:\n${upstream}`, sys, { signal, skipFirst: true });
    if (!llm.ok) return { ok: false, output: null, error: llm.error };
    const title = String(llm.data.title ?? node.title ?? 'Talia fiszek').trim() || 'Talia fiszek';
    const validCards = (Array.isArray(llm.data.cards) ? llm.data.cards : [])
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
      .map((c) => ({ front: String(c.front ?? c.question ?? '').trim(), back: String(c.back ?? c.answer ?? '').trim(), hint: c.hint ? String(c.hint).trim() : undefined }))
      .filter((c) => c.front.length > 0 && c.back.length > 0);
    if (validCards.length === 0) return { ok: false, output: null, error: 'Nie wygenerowano żadnych poprawnych fiszek.' };
    const deck = learning.createDeck({ title, description: String(llm.data.description ?? '') });
    const created = learning.addCardsBatch(deck.id, validCards);
    const out = { ok: true, id: deck.id, kind: 'flashcards' as const, title, count: created.length, cards: created };
    return { ok: true, output: out, json: out, costEstimate: 0.001 };
  }

  const sys = 'Zwróć wyłącznie czysty JSON quizu: {"title": string, "topic": string, "difficulty": "easy"|"medium"|"hard", "questions": [{"id": string, "question": string, "options": string[4], "correctIndex": number, "explanation": string}]}. Wygeneruj 5 pytań po polsku.';
  let llm = await generateJsonHedged(`Temat: ${prompt}\n\nMateriał źródłowy:\n${upstream}`, sys, { signal });
  let questions = llm.ok ? parseQuizQuestions(llm.data) : [];
  if (!llm.ok || questions.length === 0) {
    llm = await generateJsonHedged(`Popraw i zwróć wyłącznie pełny JSON quizu. Temat: ${prompt}\n\nMateriał:\n${upstream}`, sys, { signal, skipFirst: true });
    questions = llm.ok ? parseQuizQuestions(llm.data) : [];
  }
  if (!llm.ok) return { ok: false, output: null, error: llm.error };
  if (questions.length === 0) return { ok: false, output: null, error: 'Nie wygenerowano żadnych poprawnych pytań quizu.' };

  const title = String(llm.data.title ?? node.title ?? 'Quiz').trim() || 'Quiz';
  const quiz = learning.createQuiz({
    title,
    topic: String(llm.data.topic ?? prompt.slice(0, 80)),
    difficulty: llm.data.difficulty === 'easy' || llm.data.difficulty === 'hard' ? llm.data.difficulty : 'medium',
    questions,
  });
  const out = { ok: true, id: quiz.id, kind: 'quiz' as const, title, count: questions.length, questions };
  return { ok: true, output: out, json: out, costEstimate: 0.001 };
}

export async function executePresentationWorkflowNode(opts: {
  node: WorkflowNode; inputs: Record<string, unknown>; exprCtx: ExpressionContext; signal?: AbortSignal;
}): Promise<ContentNodeResult> {
  const { node, inputs, exprCtx, signal } = opts;
  const cfg = (node.data?.config ?? {}) as Record<string, unknown>;
  const outDir = getWorkflowOutputDir();
  let spec = (cfg.spec && typeof cfg.spec === 'object' ? cfg.spec : null) as Record<string, unknown> | null;
  if (!spec) {
    const prompt = resolveWorkflowTemplate(String(cfg.prompt ?? inputs.prompt ?? node.title ?? 'Prezentacja'), exprCtx);
    const llm = await generateJsonHedged(
      `Temat: ${prompt}\n\nDane:\n${stringifyUpstream(inputs)}`,
      'Zwróć wyłącznie poprawny JSON spec prezentacji: {"title": string, "theme": "executive_navy", "plan": {"topic": string, "coreThesis": string}, "slides": [...]}. Minimum 5 różnorodnych slajdów.',
      { signal, timeoutMs: 25_000 },
    );
    if (!llm.ok) return { ok: false, output: null, error: llm.error };
    spec = llm.data;
  }
  const outputPath = path.join(outDir, `${safeDocBase(String(spec.title ?? node.title ?? 'presentation'), 'presentation')}_${Date.now()}.pptx`);
  const res = await executePresentationTool('presentation_create', { outputPath, spec, applyEffects: false }, [outDir]);
  if (!res.ok) return { ok: false, output: null, error: res.error || 'presentation_create failed' };
  const slideCount = Array.isArray(spec.slides) ? spec.slides.length : 0;
  const out = { path: outputPath, slideCount, verificationStatus: res.verified ? 'verified' : 'unverified' };
  return { ok: true, output: out, json: out, costEstimate: 0.003 };
}

export async function executeOutputWorkflowNode(opts: {
  node: WorkflowNode; inputs: Record<string, unknown>; workflowId: string;
}): Promise<ContentNodeResult> {
  const { node, inputs, workflowId } = opts;
  const cfg = (node.data?.config ?? {}) as Record<string, unknown>;
  const target = String(cfg.target ?? cfg.outputTarget ?? cfg.mode ?? 'open_canvas').toLowerCase();
  const payload = inputs.input ?? inputs;
  if (target === 'media_vault') { const out = { target: 'media_vault', saved: true, artifact: payload }; return { ok: true, output: out, json: out, costEstimate: 0 }; }
  if (target === 'notification') {
    const msg = typeof payload === 'string' ? payload.slice(0, 240) : JSON.stringify(payload).slice(0, 240);
    emitTransientEvent({ type: 'notification.created', notification: { id: `notif-${Date.now()}`, title: node.title || 'Workflow zakończony', body: msg, severity: 'info', read: false, createdAt: new Date().toISOString(), source: workflowId } as never });
    const out = { target: 'notification', notified: true, message: msg };
    return { ok: true, output: out, json: out, costEstimate: 0 };
  }
  if (target === 'save_file') {
    const outDir = getWorkflowOutputDir();
    const rawName = String(cfg.filename ?? cfg.path ?? `output_${Date.now()}.txt`).replace(/[\\/]+/g, '_');
    const filePath = path.join(outDir, path.basename(rawName));
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
    writeFileSync(filePath, text, 'utf8');
    const out = { target: 'save_file', path: filePath, bytes: Buffer.byteLength(text, 'utf8') };
    return { ok: true, output: out, json: out, costEstimate: 0 };
  }
  const out = { target: 'open_canvas', content: payload };
  return { ok: true, output: out, json: out, costEstimate: 0 };
}
