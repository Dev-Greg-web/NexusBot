import { routeChatStream, type RouteRequest } from '../router/router.ts';
import type { IncomingAttachment, ToolStepPayload } from '../tools/toolRunner.ts';

export type SummaryDetailLevel = 'short' | 'detailed';

export interface SummarySourceInput {
  id: string;
  label: string;
  content: string;
  kind?: 'user_text' | 'attachment' | 'tool_output' | 'document' | 'context';
}

export interface SourceSummaryResult {
  id: string;
  label: string;
  charCount: number;
  chunkCount: number;
  facts: string[];
  numbers: string[];
  decisions: string[];
  limitations: string[];
  summaryText: string;
}

export interface SummarizeSkillResult {
  ok: boolean;
  status: 'completed' | 'empty_input' | 'error';
  mode: 'llm' | 'extractive_fallback';
  detailLevel: SummaryDetailLevel;
  sources: Array<{ id: string; label: string; charCount: number; chunkCount: number }>;
  perSource: SourceSummaryResult[];
  facts: string[];
  inferences: string[];
  limitations: string[];
  summary: string;
  error?: string;
}

const DEFAULT_CHUNK_SIZE = 2400;
const CHUNK_OVERLAP = 200;

const DECISION_RE = /\b(decided|decision|approved|rejected|must|required|should|agreed|chosen|will\s+use|decyzj|ustalono|zatwierdzono|odrzucono|wybrano|należy|wymagan|zdecydowano|priorytet)\b/i;
const LIMIT_RE = /\b(limit|limitation|constraint|risk|blocker|cannot|can't|unsupported|excluded|not\s+included|deadline|warning|ograniczen|ryzyko|brak|nie\s+można|wykluczon|nie\s+obejmuje|termin|uwaga)\b/i;
const NUMBER_FACT_RE = /(?:[$€£]?\d+(?:[.,]\d+)?(?:\s*(?:%|ms|s|min|h|KB|MB|GB|TB|zł|PLN|USD|EUR|x|k|M|B))?|\b\d{4}-\d{2}-\d{2}\b|\bv\d+(?:\.\d+)+)/g;
const PROPER_NAME_RE = /\b[A-ZŻŹĆĄŚĘŁÓŃ][a-zżźćąśęłóńA-ZŻŹĆĄŚĘŁÓŃ0-9_-]{2,}(?:\s+[A-ZŻŹĆĄŚĘŁÓŃ][a-zżźćąśęłóńA-ZŻŹĆĄŚĘŁÓŃ0-9_-]{2,})?/g;

export function detectDetailLevel(instruction: string): SummaryDetailLevel {
  if (/\b(detailed|detail|full|comprehensive|thorough|in[- ]depth|szczegół|szczegol|dokładn|dokladn|pełne|pelne|rozszerzon|wyczerpuj)\b/i.test(instruction)) {
    return 'detailed';
  }
  if (/\b(short|brief|concise|tldr|tl;dr|quick|krótk|krotk|zwięzł|zwiezl|skrót|skrot)\b/i.test(instruction)) {
    return 'short';
  }
  return 'short';
}

export function chunkText(text: string, maxChars = DEFAULT_CHUNK_SIZE, overlap = CHUNK_OVERLAP): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const paragraphs = normalized.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = '';

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    if (trimmed.length > maxChars) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      for (let i = 0; i < trimmed.length; i += Math.max(200, maxChars - overlap)) {
        chunks.push(trimmed.slice(i, i + maxChars).trim());
        if (i + maxChars >= trimmed.length) break;
      }
      continue;
    }
    if ((current ? current.length + 2 : 0) + trimmed.length > maxChars) {
      chunks.push(current.trim());
      const tail = overlap > 0 ? current.slice(-overlap) : '';
      current = tail ? `${tail}\n\n${trimmed}` : trimmed;
    } else {
      current = current ? `${current}\n\n${trimmed}` : trimmed;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n+|(?<=[.!?])\s+(?=[A-ZŻŹĆĄŚĘŁÓŃ0-9\-•*#])/)
    .map((s) => s.replace(/^[•*\-\d.)]+\s+/, '').replace(/^#{1,6}\s+/, '').trim())
    .filter((s) => s.length >= 4 && /[\p{L}\p{N}]/u.test(s));
}

function scoreSentence(sentence: string, isFirstInSection: boolean): number {
  let score = 0;
  if (isFirstInSection) score += 1.5;
  const nums = sentence.match(NUMBER_FACT_RE);
  if (nums) score += Math.min(4, nums.length * 1.2);
  if (DECISION_RE.test(sentence)) score += 2.5;
  if (LIMIT_RE.test(sentence)) score += 2.2;
  const entities = sentence.match(PROPER_NAME_RE);
  if (entities) score += Math.min(2.5, entities.length * 0.4);
  if (sentence.length >= 40 && sentence.length <= 240) score += 1.0;
  if (sentence.length > 360) score -= 0.5;
  return score;
}

function uniqueStrings(items: string[], max = 20): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = raw.trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

function analyzeSourceDeterministic(source: SummarySourceInput, detail: SummaryDetailLevel): SourceSummaryResult {
  const chunks = chunkText(source.content);
  const maxPerChunk = detail === 'detailed' ? 4 : 2;
  const maxTotal = detail === 'detailed' ? 12 : 6;
  const picked: Array<{ text: string; score: number; chunkIdx: number; order: number }> = [];
  const decisions: string[] = [];
  const limitations: string[] = [];
  const numbers: string[] = [];
  let order = 0;

  for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
    const sentences = splitSentences(chunks[cIdx]);
    const scored = sentences.map((text, sIdx) => ({
      text,
      score: scoreSentence(text, sIdx === 0),
      chunkIdx: cIdx,
      order: order++,
    }));

    for (const s of scored) {
      if (DECISION_RE.test(s.text)) decisions.push(s.text);
      if (LIMIT_RE.test(s.text)) limitations.push(s.text);
      const foundNums = s.text.match(NUMBER_FACT_RE);
      if (foundNums) {
        for (const n of foundNums) {
          if (n.length >= 2) numbers.push(n);
        }
      }
    }

    // Guarantee representation from EVERY chunk (start, middle, and end of long text)
    const topFromChunk = [...scored].sort((a, b) => b.score - a.score).slice(0, maxPerChunk);
    picked.push(...topFromChunk);
  }

  // Deduplicate and preserve original document order
  const seen = new Set<string>();
  const deduped = picked
    .sort((a, b) => a.order - b.order)
    .filter((item) => {
      const k = item.text.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

  // If still over maxTotal, keep highest-scored while ensuring first & last chunk coverage
  let selected = deduped;
  if (deduped.length > maxTotal) {
    const byChunk = new Map<number, typeof deduped[number]>();
    for (const item of deduped) {
      const prev = byChunk.get(item.chunkIdx);
      if (!prev || item.score > prev.score) byChunk.set(item.chunkIdx, item);
    }
    const anchors = [...byChunk.values()];
    const anchorSet = new Set(anchors.map((a) => a.order));
    const extras = deduped
      .filter((i) => !anchorSet.has(i.order))
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.max(0, maxTotal - anchors.length));
    selected = [...anchors, ...extras].sort((a, b) => a.order - b.order);
  }

  const facts = selected.map((s) => s.text);
  const uniqDecisions = uniqueStrings(decisions, detail === 'detailed' ? 8 : 4);
  const uniqLimits = uniqueStrings(limitations, detail === 'detailed' ? 8 : 4);
  const uniqNumbers = uniqueStrings(numbers, 18);

  const lines = facts.map((f) => `- ${f}`);
  return {
    id: source.id,
    label: source.label,
    charCount: source.content.length,
    chunkCount: chunks.length,
    facts,
    numbers: uniqNumbers,
    decisions: uniqDecisions,
    limitations: uniqLimits,
    summaryText: lines.join('\n') || source.content.slice(0, 300).trim(),
  };
}

export function collectSummarySources(input: {
  rawInstruction: string;
  attachments?: IncomingAttachment[];
  documents?: Array<{ label: string; content: string }>;
  toolContext?: string | null;
  conversationText?: string | null;
}): { instruction: string; sources: SummarySourceInput[] } {
  const instruction = input.rawInstruction.replace(/^\/summarize\b/i, '').trim();
  const sources: SummarySourceInput[] = [];

  if (input.documents?.length) {
    input.documents.forEach((doc, idx) => {
      if (doc.content.trim()) {
        sources.push({ id: `doc-${idx + 1}`, label: doc.label || `Dokument ${idx + 1}`, content: doc.content.trim(), kind: 'document' });
      }
    });
  }
  if (input.attachments?.length) {
    for (const att of input.attachments) {
      if (att.kind === 'text' && att.textContent?.trim()) {
        sources.push({ id: att.id, label: att.name, content: att.textContent.trim(), kind: 'attachment' });
      }
    }
  }
  if (input.toolContext?.trim()) {
    sources.push({ id: 'tool-context', label: 'Wyniki narzędzi', content: input.toolContext.trim(), kind: 'tool_output' });
  }
  if (instruction.length >= 25 && (sources.length === 0 || instruction.length >= 120)) {
    sources.push({ id: 'user-text', label: 'Tekst użytkownika', content: instruction, kind: 'user_text' });
  }
  if (sources.length === 0 && input.conversationText?.trim()) {
    sources.push({ id: 'conversation-context', label: 'Poprzednia rozmowa', content: input.conversationText.trim(), kind: 'context' });
  }
  return { instruction, sources };
}

async function runLlmSummarization(
  routeConfig: Omit<RouteRequest, 'messages'>,
  sources: SummarySourceInput[],
  detail: SummaryDetailLevel,
  instruction: string,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!routeConfig.primary) return null;
  const chunkSummaries: string[] = [];
  for (const src of sources) {
    const chunks = chunkText(src.content, 6000, 300);
    for (let i = 0; i < chunks.length; i++) {
      let out = '';
      let errored = false;
      const chunkPrompt = chunks.length > 1
        ? `Summarize part ${i + 1}/${chunks.length} of source "${src.label}". Preserve ALL key facts, numbers, dates, names, decisions, and limitations. Do NOT invent anything.\n\n${chunks[i]}`
        : `Summarize source "${src.label}". Preserve ALL key facts, numbers, dates, names, decisions, and limitations. Do NOT invent anything.\n\n${chunks[i]}`;
      await routeChatStream(
        {
          ...routeConfig,
          params: { ...routeConfig.params, temperature: Math.min(routeConfig.params.temperature, 0.2) },
          messages: [
            { role: 'system', content: 'You are a factual summarization engine. Never fabricate facts. Clearly separate facts from inferences.' },
            { role: 'user', content: chunkPrompt },
          ],
        },
        (ev) => { if (ev.type === 'delta') out = ev.replace ? ev.text : out + ev.text; else if (ev.type === 'error') errored = true; },
        signal,
      );
      if (errored || !out.trim()) return null;
      chunkSummaries.push(`[${src.label}${chunks.length > 1 ? ` cz. ${i + 1}/${chunks.length}` : ''}]\n${out.trim()}`);
    }
  }
  let finalOut = '';
  let finalErr = false;
  const style = detail === 'detailed' ? 'szczegółowe i wyczerpujące' : 'zwięzłe i konkretne';
  await routeChatStream(
    {
      ...routeConfig,
      params: { ...routeConfig.params, temperature: Math.min(routeConfig.params.temperature, 0.2) },
      messages: [
        { role: 'system', content: 'Prepare a structured Polish summary with sections: "Podsumowanie", "Fakty ze źródeł", "Wnioski / Uwagi", "Ograniczenia", and "Źródła". Never invent information absent from sources.' },
        { role: 'user', content: `Instruction: ${instruction || '(brak dodatkowych wymagań)'}\nStyle: ${style}\nMultiple sources: ${sources.length > 1 ? 'Provide a brief section per source plus a combined summary.' : 'Single source.'}\n\n${chunkSummaries.join('\n\n---\n\n')}` },
      ],
    },
    (ev) => { if (ev.type === 'delta') finalOut = ev.replace ? ev.text : finalOut + ev.text; else if (ev.type === 'error') finalErr = true; },
    signal,
  );
  return !finalErr && finalOut.trim() ? finalOut.trim() : null;
}

export async function runSummarizeSkill(opts: {
  text: string;
  attachments?: IncomingAttachment[];
  documents?: Array<{ label: string; content: string }>;
  toolContext?: string | null;
  conversationText?: string | null;
  detailLevel?: SummaryDetailLevel;
  routeConfig?: Omit<RouteRequest, 'messages'>;
  useLlm?: boolean;
  emitStep?: (step: ToolStepPayload) => void;
  signal?: AbortSignal;
}): Promise<SummarizeSkillResult> {
  const { instruction, sources } = collectSummarySources({
    rawInstruction: opts.text,
    attachments: opts.attachments,
    documents: opts.documents,
    toolContext: opts.toolContext,
    conversationText: opts.conversationText,
  });
  const detailLevel = opts.detailLevel ?? detectDetailLevel(instruction);

  if (sources.length === 0) {
    const msg = 'Brak treści do podsumowania. Wklej tekst po `/summarize`, załącz plik tekstowy lub wskaż dane źródłowe.';
    opts.emitStep?.({ id: `skill-sum-empty-${Date.now()}`, kind: 'tool_error', title: '/summarize', text: msg, status: 'error', timestamp: Date.now(), toolId: 'summarize', verified: false });
    return { ok: false, status: 'empty_input', mode: 'extractive_fallback', detailLevel, sources: [], perSource: [], facts: [], inferences: [], limitations: [msg], summary: msg, error: msg };
  }

  opts.emitStep?.({
    id: `skill-sum-start-${Date.now()}`,
    kind: 'tool_call',
    title: '/summarize',
    text: `Analizuję ${sources.length} źródło/źródła (tryb: ${detailLevel})…`,
    status: 'done',
    timestamp: Date.now(),
    toolId: 'summarize',
  });

  const perSource = sources.map((s) => analyzeSourceDeterministic(s, detailLevel));
  const allFacts = uniqueStrings(perSource.flatMap((p) => p.facts), detailLevel === 'detailed' ? 24 : 10);
  const allDecisions = uniqueStrings(perSource.flatMap((p) => p.decisions), 10);
  const allLimits = uniqueStrings(perSource.flatMap((p) => p.limitations), 10);
  const inferences: string[] = [];
  if (perSource.some((p) => p.chunkCount > 1)) {
    inferences.push(`Długie źródła zostały podzielone na segmenty (${perSource.reduce((a, b) => a + b.chunkCount, 0)} łącznie), aby nie obcinać końcowych sekcji.`);
  }
  if (allDecisions.length > 0) inferences.push(`Wykryto ${allDecisions.length} potencjalnych decyzji/ustaleń na podstawie słów kluczowych.`);

  let llmText: string | null = null;
  if (opts.useLlm !== false && opts.routeConfig?.primary) {
    try {
      llmText = await runLlmSummarization(opts.routeConfig, sources, detailLevel, instruction, opts.signal);
    } catch {
      llmText = null;
    }
  }

  const mode: SummarizeSkillResult['mode'] = llmText ? 'llm' : 'extractive_fallback';
  const modeNote = llmText
    ? 'Tryb: LLM (streszczenie wygenerowane na podstawie chunkowanych źródeł).'
    : 'Tryb: deterministyczna analiza ekstrakcyjna (brak aktywnego silnika LLM — nie wygenerowano parafrazy AI; zachowano oryginalne zdania, liczby, nazwy i decyzje ze wszystkich segmentów).';

  const parts: string[] = [];
  if (llmText) {
    parts.push(llmText, `_${modeNote}_`);
  } else {
    parts.push(`### Podsumowanie (${detailLevel === 'detailed' ? 'szczegółowe' : 'krótkie'})`);
    parts.push(`_${modeNote}_`);
    if (perSource.length > 1) {
      parts.push('#### Podsumowanie według źródeł');
      for (const ps of perSource) {
        parts.push(`**${ps.label}** (${ps.charCount} znaków, ${ps.chunkCount} segm.)\n${ps.summaryText}`);
      }
      parts.push(`#### Wspólne fakty (${allFacts.length})\n${allFacts.map((f) => `- ${f}`).join('\n')}`);
    } else {
      parts.push(`#### Fakty ze źródła\n${allFacts.map((f) => `- ${f}`).join('\n')}`);
    }
    const allNums = uniqueStrings(perSource.flatMap((p) => p.numbers), 20);
    if (allNums.length > 0) parts.push(`#### Kluczowe liczby i oznaczenia\n${allNums.join(', ')}`);
    if (allDecisions.length > 0) parts.push(`#### Decyzje i wymagania\n${allDecisions.map((d) => `- ${d}`).join('\n')}`);
    if (allLimits.length > 0) parts.push(`#### Ograniczenia / ryzyka ze źródła\n${allLimits.map((l) => `- ${l}`).join('\n')}`);
    parts.push(`#### Wnioski / uwagi techniczne (oddzielone od faktów)\n${inferences.map((i) => `- ${i}`).join('\n') || '- Brak dodatkowych wniosków poza faktami ze źródła.'}`);
    parts.push(`#### Źródła\n${perSource.map((p) => `- ${p.label} (${p.charCount} znaków, ${p.chunkCount} segm.)`).join('\n')}`);
  }

  const summary = parts.join('\n\n');
  opts.emitStep?.({
    id: `skill-sum-done-${Date.now()}`,
    kind: 'tool_call',
    title: '/summarize',
    text: `Ukończono podsumowanie (${sources.length} źródeł, tryb: ${mode}).`,
    status: 'done',
    timestamp: Date.now(),
    toolId: 'summarize',
    verified: true,
    resultSummary: `${sources.length} sources, ${allFacts.length} facts, mode=${mode}`,
  });

  return {
    ok: true,
    status: 'completed',
    mode,
    detailLevel,
    sources: perSource.map(({ id, label, charCount, chunkCount }) => ({ id, label, charCount, chunkCount })),
    perSource,
    facts: allFacts,
    inferences,
    limitations: allLimits,
    summary,
  };
}
