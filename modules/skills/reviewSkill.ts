import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { routeChatStream, type RouteRequest } from '../router/router.ts';
import type { IncomingAttachment, ToolStepPayload } from '../tools/toolRunner.ts';
import {
  analyzeFileStatic,
  checkRequirementsCoverage,
  type ReviewFinding,
  type ReviewInputFile,
  type ReviewSeverity,
} from './reviewChecks.ts';

export interface ReviewSkillResult {
  ok: boolean;
  status: 'completed' | 'insufficient_input' | 'error';
  scope: {
    filesReviewed: string[];
    totalLines: number;
    executedCode: false;
    mode: 'static_only' | 'static_plus_llm';
  };
  findings: ReviewFinding[];
  severityCounts: Record<ReviewSeverity, number>;
  unverified: string[];
  report: string;
  error?: string;
}

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'coverage', 'build', '__pycache__']);
const REVIEWABLE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|json|md|txt|html|css|sql|yaml|yml)$/i;

function extractFencedCodeBlocks(text: string): ReviewInputFile[] {
  const out: ReviewInputFile[] = [];
  const regex = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;
  let idx = 1;
  for (const m of text.matchAll(regex)) {
    const lang = (m[1] || 'txt').toLowerCase();
    const content = m[2];
    if (!content.trim()) continue;
    const ext = lang === 'python' ? 'py' : lang === 'typescript' ? 'ts' : lang === 'javascript' ? 'js' : lang || 'txt';
    out.push({ name: `snippet-${idx}.${ext}`, content, kind: ['md', 'txt'].includes(ext) ? 'document' : 'code' });
    idx++;
  }
  return out;
}

function collectFilesFromPath(
  targetPath: string,
  approvedDirs: string[],
  allowAllUserDirs: boolean,
  maxFiles = 20,
): { files: ReviewInputFile[]; skipped: string[] } {
  const canonical = validateApprovedPath(targetPath, approvedDirs, { allowAllUserDirs });
  if (!existsSync(canonical)) throw new Error(`Path not found: ${canonical}`);
  const files: ReviewInputFile[] = [];
  const skipped: string[] = [];

  const visit = (p: string, depth: number) => {
    if (files.length >= maxFiles) return;
    const st = statSync(p);
    if (st.isFile()) {
      if (!REVIEWABLE_EXT.test(p)) {
        skipped.push(`${path.basename(p)} (unsupported extension)`);
        return;
      }
      if (st.size > 150_000) {
        skipped.push(`${path.basename(p)} (>150 KB skipped)`);
        return;
      }
      const content = readFileSync(p, 'utf8');
      const rel = path.relative(canonical, p) || path.basename(p);
      files.push({
        name: rel.replace(/\\/g, '/'),
        content,
        kind: /\.(md|txt)$/i.test(p) ? 'document' : /\.json$/i.test(p) ? 'config' : 'code',
      });
      return;
    }
    if (!st.isDirectory() || depth > 4) return;
    for (const entry of readdirSync(p, { withFileTypes: true })) {
      if (files.length >= maxFiles) break;
      if (SKIP_DIRS.has(entry.name)) continue;
      visit(path.join(p, entry.name), depth + 1);
    }
  };
  visit(canonical, 0);
  return { files, skipped };
}

function severityRank(s: ReviewSeverity): number {
  return s === 'CRITICAL' ? 0 : s === 'HIGH' ? 1 : s === 'MEDIUM' ? 2 : s === 'LOW' ? 3 : 4;
}

export async function runReviewSkill(opts: {
  text: string;
  attachments?: IncomingAttachment[];
  files?: ReviewInputFile[];
  targetPath?: string;
  approvedDirs?: string[];
  allowAllUserDirs?: boolean;
  requirements?: string;
  routeConfig?: Omit<RouteRequest, 'messages'>;
  useLlm?: boolean;
  emitStep?: (step: ToolStepPayload) => void;
  signal?: AbortSignal;
}): Promise<ReviewSkillResult> {
  const instruction = opts.text.replace(/^\/review\b/i, '').trim();
  const collected: ReviewInputFile[] = [];
  const unverified: string[] = [
    'Kod NIE został uruchomiony (wykonano wyłącznie analizę statyczną — błędy runtime zależne od danych wejściowych wymagają wykonania testów lub `@code_runner`).',
  ];

  if (opts.files?.length) collected.push(...opts.files);

  if (opts.targetPath?.trim()) {
    try {
      const fromDisk = collectFilesFromPath(
        opts.targetPath,
        opts.approvedDirs ?? [],
        Boolean(opts.allowAllUserDirs),
      );
      collected.push(...fromDisk.files);
      for (const s of fromDisk.skipped) unverified.push(`Pominięto plik: ${s}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      opts.emitStep?.({ id: `skill-rev-err-${Date.now()}`, kind: 'tool_error', title: '/review', text: msg, status: 'error', timestamp: Date.now(), toolId: 'review', verified: false });
      return {
        ok: false,
        status: 'error',
        scope: { filesReviewed: [], totalLines: 0, executedCode: false, mode: 'static_only' },
        findings: [],
        severityCounts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 },
        unverified: [msg],
        report: `Nie można przeprowadzić przeglądu ścieżki \`${opts.targetPath}\`: ${msg}`,
        error: msg,
      };
    }
  }

  if (opts.attachments?.length) {
    for (const att of opts.attachments) {
      if (att.kind === 'text' && att.textContent?.trim()) {
        collected.push({
          name: att.name,
          content: att.textContent,
          kind: /\.(md|txt)$/i.test(att.name) ? 'document' : /\.json$/i.test(att.name) ? 'config' : 'code',
        });
      } else if (att.kind === 'binary' || att.kind === 'image') {
        unverified.push(`Plik binarny/obraz "${att.name}" nie podlega statycznej analizie kodu.`);
      }
    }
  }

  const inlineBlocks = extractFencedCodeBlocks(instruction);
  collected.push(...inlineBlocks);

  if (collected.length === 0 && instruction.length >= 40) {
    collected.push({ name: 'user-input.md', content: instruction, kind: 'document' });
    unverified.push('Przeanalizowano wyłącznie treść wiadomości (brak załączonych plików lub ścieżki projektu).');
  }

  if (collected.length === 0) {
    const msg = 'Brak wystarczających danych do przeglądu. Wklej kod w bloku ```...```, podaj dokument, załącz pliki lub wskaż zatwierdzoną ścieżkę projektu.';
    opts.emitStep?.({ id: `skill-rev-empty-${Date.now()}`, kind: 'tool_error', title: '/review', text: msg, status: 'error', timestamp: Date.now(), toolId: 'review', verified: false });
    return {
      ok: false,
      status: 'insufficient_input',
      scope: { filesReviewed: [], totalLines: 0, executedCode: false, mode: 'static_only' },
      findings: [],
      severityCounts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 },
      unverified: [msg],
      report: msg,
      error: msg,
    };
  }

  opts.emitStep?.({
    id: `skill-rev-start-${Date.now()}`,
    kind: 'tool_call',
    title: '/review',
    text: `Analiza statyczna ${collected.length} pliku/fragmentów…`,
    status: 'done',
    timestamp: Date.now(),
    toolId: 'review',
  });

  const rawFindings: ReviewFinding[] = [];
  let totalLines = 0;
  for (const file of collected) {
    totalLines += file.content.split(/\r?\n/).length;
    rawFindings.push(...analyzeFileStatic(file));
  }
  if (opts.requirements?.trim()) {
    rawFindings.push(...checkRequirementsCoverage(opts.requirements, collected));
  } else {
    unverified.push('Nie przekazano jawnej listy wymagań — zgodność z wymaganiami użytkownika nie była automatycznie porównywana.');
  }

  // Sort by severity then file/line and assign deterministic IDs
  const findings = rawFindings
    .sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0))
    .map((f, idx) => ({ ...f, id: `REV-${String(idx + 1).padStart(3, '0')}` }));

  const severityCounts: Record<ReviewSeverity, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 };
  for (const f of findings) severityCounts[f.severity]++;

  let llmNotes = '';
  if (opts.useLlm !== false && opts.routeConfig?.primary) {
    try {
      let out = '';
      let errored = false;
      const digest = findings.slice(0, 20).map((f) => `- [${f.severity}] ${f.file}${f.line ? `:${f.line}` : ''} ${f.title}: ${f.evidence}`).join('\n') || '(no static findings)';
      await routeChatStream(
        {
          ...opts.routeConfig,
          params: { ...opts.routeConfig.params, temperature: Math.min(opts.routeConfig.params.temperature, 0.2) },
          messages: [
            { role: 'system', content: 'Provide concise additional review observations in Polish based ONLY on the provided static findings and files. Never invent bugs without evidence. Never claim code was executed.' },
            { role: 'user', content: `Request: ${instruction || '(review)'}\nFiles: ${collected.map((c) => c.name).join(', ')}\nStatic findings:\n${digest}` },
          ],
        },
        (ev) => { if (ev.type === 'delta') out = ev.replace ? ev.text : out + ev.text; else if (ev.type === 'error') errored = true; },
        opts.signal,
      );
      if (!errored && out.trim()) llmNotes = out.trim();
    } catch {
      llmNotes = '';
    }
  }

  const mode: ReviewSkillResult['scope']['mode'] = llmNotes ? 'static_plus_llm' : 'static_only';
  const sections: string[] = [
    '### Raport przeglądu (`/review`)',
    `#### 1. Zakres przeprowadzonego przeglądu\n- Pliki/fragmenty (${collected.length}): ${collected.map((f) => `\`${f.name}\``).join(', ')}\n- Łącznie linii: ${totalLines}\n- Tryb: ${mode === 'static_plus_llm' ? 'analiza statyczna + komentarz LLM' : 'wyłącznie deterministyczna analiza statyczna (bez uruchomienia kodu)'}\n- Kod uruchomiony: **NIE**`,
  ];

  if (findings.length === 0) {
    sections.push('#### 2. Konkretne ustalenia\nNie wykryto żadnych problemów w zakresie przeprowadzonej analizy statycznej.');
    sections.push('#### 3. Poziom ważności problemów\n- CRITICAL: 0 | HIGH: 0 | MEDIUM: 0 | LOW: 0 | INFO: 0');
  } else {
    sections.push(
      `#### 2. Konkretne ustalenia (${findings.length})\n` +
        findings.map((f) => `- **${f.id}** [${f.severity}] \`${f.file}${f.line ? `:${f.line}` : ''}\` — ${f.title}\n  Dowód: \`${f.evidence}\``).join('\n'),
    );
    sections.push(
      `#### 3. Poziom ważności problemów\n- CRITICAL: ${severityCounts.CRITICAL} | HIGH: ${severityCounts.HIGH} | MEDIUM: ${severityCounts.MEDIUM} | LOW: ${severityCounts.LOW} | INFO: ${severityCounts.INFO}`,
    );
    sections.push(
      '#### 4. Pliki i fragmenty\n' +
        [...new Set(findings.map((f) => f.file))].map((file) => {
          const count = findings.filter((f) => f.file === file).length;
          return `- \`${file}\` (${count} ustaleń)`;
        }).join('\n'),
    );
    sections.push(
      '#### 5. Uzasadnienie istotnych ustaleń\n' +
        findings.filter((f) => f.severity !== 'INFO').map((f) => `- **${f.id}**: ${f.rationale}`).join('\n') || '- Brak ustaleń wyższych niż INFO.',
    );
    sections.push(
      '#### 6. Rekomendowane poprawki\n' +
        findings.map((f) => `- **${f.id}**: ${f.recommendation}`).join('\n'),
    );
  }

  if (llmNotes) sections.push(`#### Dodatkowe uwagi modelu\n${llmNotes}`);
  sections.push(`#### 7. Czego nie udało się zweryfikować\n${unverified.map((u) => `- ${u}`).join('\n')}`);

  opts.emitStep?.({
    id: `skill-rev-done-${Date.now()}`,
    kind: 'tool_call',
    title: '/review',
    text: `Przegląd ukończony (${collected.length} źródeł, ${findings.length} ustaleń, CRITICAL=${severityCounts.CRITICAL}, HIGH=${severityCounts.HIGH}).`,
    status: 'done',
    timestamp: Date.now(),
    toolId: 'review',
    verified: true,
    resultSummary: `${findings.length} findings across ${collected.length} files (static only)`,
  });

  return {
    ok: true,
    status: 'completed',
    scope: { filesReviewed: collected.map((f) => f.name), totalLines, executedCode: false, mode },
    findings,
    severityCounts,
    unverified,
    report: sections.join('\n\n'),
  };
}
