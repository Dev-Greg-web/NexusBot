import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from '../../shared/database/db/migrations.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { computerUseService } from '../../modules/computer-use/computerUseService.ts';
import { ensureSystemOrchestrator, ORCHESTRATOR_CORE_INSTRUCTIONS } from '../../modules/orchestrator/systemOrchestrator.ts';
import { runCodeSafely } from '../../modules/skills/codeRunner.ts';
import { runReviewSkill } from '../../modules/skills/reviewSkill.ts';
import { runSummarizeSkill } from '../../modules/skills/summarizeSkill.ts';
import { runUpgradeMemory } from '../../modules/skills/upgradeMemory.ts';
import { runMentionedTools } from '../../modules/tools/toolRunner.ts';
import { planToolRouting } from '../../modules/tools/universalToolRouter.ts';

describe('/summarize skill', () => {
  it('summarizes short text preserving numbers and proper names', async () => {
    const res = await runSummarizeSkill({
      text: '/summarize Project Apollo launched on 2025-03-14 with a budget of $420000 and 18 engineers. Decision: approved deployment to Warsaw DC.',
      useLlm: false,
    });
    expect(res.ok).toBe(true);
    expect(res.status).toBe('completed');
    expect(res.mode).toBe('extractive_fallback');
    expect(res.summary).toContain('Apollo');
    expect(res.summary).toContain('2025-03-14');
    expect(res.summary).toContain('420000');
    expect(res.summary).toContain('Warsaw');
    expect(res.summary).toMatch(/brak aktywnego silnika LLM/i);
  });

  it('handles long multi-section text without truncating the tail', async () => {
    const middleFiller = Array.from({ length: 80 }, (_, i) => `Regular filler paragraph number ${i} discussing routine operations without anomalies.`).join('\n\n');
    const longDoc = [
      'Section 1 Start: Project Helios initialized with 12 servers and 99.5% uptime target.',
      middleFiller,
      'Section Final Tail: Critical deadline is 2026-11-30 and budget cap is €750000. Decision: freeze API v2.4.',
    ].join('\n\n');
    const res = await runSummarizeSkill({
      text: '/summarize detailed',
      documents: [{ label: 'helios.md', content: longDoc }],
      useLlm: false,
    });
    expect(res.ok).toBe(true);
    expect(res.sources[0].chunkCount).toBeGreaterThan(1);
    expect(res.summary).toContain('Helios');
    expect(res.summary).toContain('2026-11-30');
    expect(res.summary).toContain('750000');
  });

  it('summarizes multiple sources individually and jointly', async () => {
    const res = await runSummarizeSkill({
      text: '/summarize',
      documents: [
        { label: 'sales.md', content: 'Q1 revenue reached 1250000 PLN across Poland and Germany. Decision: expand Warsaw team by 4 roles.' },
        { label: 'risks.md', content: 'Limitation: supplier lead time is 14 days and currency risk is 3.5% EUR/PLN.' },
      ],
      useLlm: false,
    });
    expect(res.ok).toBe(true);
    expect(res.perSource).toHaveLength(2);
    expect(res.summary).toContain('sales.md');
    expect(res.summary).toContain('risks.md');
    expect(res.summary).toContain('1250000');
    expect(res.summary).toContain('14');
  });

  it('returns honest empty_input error when no content is provided', async () => {
    const res = await runSummarizeSkill({ text: '/summarize', useLlm: false });
    expect(res.ok).toBe(false);
    expect(res.status).toBe('empty_input');
  });
});

describe('/review skill', () => {
  it('reports zero findings on clean code and never claims execution', async () => {
    const res = await runReviewSkill({
      text: '/review\n```ts\nexport function add(a: number, b: number): number {\n  return a + b;\n}\n```',
      useLlm: false,
    });
    expect(res.ok).toBe(true);
    expect(res.findings).toHaveLength(0);
    expect(res.scope.executedCode).toBe(false);
    expect(res.report).toContain('Kod uruchomiony: **NIE**');
  });

  it('detects specific bugs and security issues with evidence', async () => {
    const res = await runReviewSkill({
      text: '/review',
      files: [
        {
          name: 'bad.js',
          content: [
            'const apiKey = "super_secret_token_123456";',
            'function calc(x) { return x / 0; }',
            'function run(code) { return eval(code); }',
          ].join('\n'),
        },
      ],
      useLlm: false,
    });
    expect(res.ok).toBe(true);
    expect(res.severityCounts.CRITICAL).toBeGreaterThanOrEqual(2);
    expect(res.severityCounts.HIGH).toBeGreaterThanOrEqual(1);
    expect(res.findings.some((f) => /secret|api key/i.test(f.title))).toBe(true);
    expect(res.findings.some((f) => /eval/i.test(f.title))).toBe(true);
    expect(res.findings.some((f) => /division by literal zero/i.test(f.title))).toBe(true);
  });

  it('returns insufficient_input when empty', async () => {
    const res = await runReviewSkill({ text: '/review', useLlm: false });
    expect(res.ok).toBe(false);
    expect(res.status).toBe('insufficient_input');
  });

  it('reviews a real approved directory on disk', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-rev-test-'));
    try {
      writeFileSync(path.join(dir, 'ok.ts'), 'export const greet = (name: string): string => `hi ${name}`;\n', 'utf8');
      writeFileSync(path.join(dir, 'bug.py'), 'def load(data, items=[]):\n    return eval(data)\n', 'utf8');
      const res = await runReviewSkill({
        text: '/review',
        targetPath: dir,
        approvedDirs: [dir],
        useLlm: false,
      });
      expect(res.ok).toBe(true);
      expect(res.scope.filesReviewed).toContain('ok.ts');
      expect(res.scope.filesReviewed).toContain('bug.py');
      expect(res.findings.some((f) => f.file === 'bug.py' && f.severity === 'CRITICAL')).toBe(true);
      expect(res.findings.some((f) => f.file === 'bug.py' && /mutable default/i.test(f.title))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('@code_runner skill', () => {
  beforeEach(() => {
    if (killSwitch.isStopped()) killSwitch.release();
  });
  afterEach(() => {
    if (killSwitch.isStopped()) killSwitch.release();
  });

  it('executes valid Python code and captures stdout and outputFiles', async () => {
    const res = await runCodeSafely({
      language: 'python',
      code: 'import math\nval = math.factorial(6)\nprint(f"FACT={val}")\nwith open("out.txt", "w") as f:\n    f.write(str(val))\n',
    });
    expect(res.ok).toBe(true);
    expect(res.status).toBe('verified');
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain('FACT=720');
    expect(res.outputFiles.some((f) => f.name === 'out.txt' && f.preview === '720')).toBe(true);
  });

  it('executes valid JavaScript code with Node permission lock', async () => {
    const res = await runCodeSafely({
      language: 'javascript',
      code: 'import { writeFileSync } from "node:fs";\nconst sum = [1, 2, 3, 4, 5].reduce((a, b) => a + b, 0);\nconsole.log("SUM=" + sum);\nwriteFileSync("sum.txt", String(sum));\n',
    });
    expect(res.ok).toBe(true);
    expect(res.status).toBe('verified');
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain('SUM=15');
    expect(res.outputFiles.some((f) => f.name === 'sum.txt' && f.preview === '15')).toBe(true);
  });

  it('reports syntax and runtime errors honestly without fake success', async () => {
    const syn = await runCodeSafely({ language: 'python', code: 'def broken(:\n  pass' });
    expect(syn.ok).toBe(false);
    expect(syn.exitCode).not.toBe(0);

    const runErr = await runCodeSafely({ language: 'javascript', code: 'throw new Error("boom-123");' });
    expect(runErr.ok).toBe(false);
    expect(runErr.stderr).toContain('boom-123');
  });

  it('enforces execution timeout', async () => {
    const res = await runCodeSafely({
      language: 'python',
      code: 'import time\ntime.sleep(10)\nprint("never")',
      timeoutMs: 400,
    });
    expect(res.ok).toBe(false);
    expect(res.timedOut).toBe(true);
  });

  it('reports unavailable interpreter clearly', async () => {
    const res = await runCodeSafely({
      language: 'python',
      code: 'print(1)',
      interpreterOverride: 'nonexistent-nexus-python-binary-xyz',
    });
    expect(res.ok).toBe(false);
    expect(res.status).toBe('unavailable');
    expect(res.error).toMatch(/unavailable/i);
  });

  it('blocks path traversal, secret access, dangerous commands, and default network', async () => {
    const trav = await runCodeSafely({
      language: 'javascript',
      code: 'console.log("hi")',
      inputFiles: [{ name: '../escape.txt', content: 'x' }],
    });
    expect(trav.ok).toBe(false);
    expect(trav.status).toBe('blocked');

    const secret = await runCodeSafely({
      language: 'python',
      code: 'print(open(".nexus-secrets.enc.json").read())',
    });
    expect(secret.ok).toBe(false);
    expect(secret.status).toBe('blocked');

    const danger = await runCodeSafely({
      language: 'python',
      code: 'import os\nos.system("format C:")',
    });
    expect(danger.ok).toBe(false);
    expect(danger.status).toBe('blocked');

    const net = await runCodeSafely({
      language: 'javascript',
      code: 'fetch("https://example.com")',
    });
    expect(net.ok).toBe(false);
    expect(net.status).toBe('blocked');
  });

  it('aborts running process via AbortSignal and blocks on Emergency Stop', async () => {
    const ctrl = new AbortController();
    const promise = runCodeSafely({
      language: 'python',
      code: 'import time\ntime.sleep(10)',
      timeoutMs: 10_000,
      signal: ctrl.signal,
    });
    setTimeout(() => ctrl.abort(), 150);
    const aborted = await promise;
    expect(aborted.ok).toBe(false);
    expect(aborted.aborted).toBe(true);
    expect(aborted.status).toBe('cancelled');

    killSwitch.activate('test stop');
    const blocked = await runCodeSafely({ language: 'javascript', code: 'console.log(1)' });
    expect(blocked.ok).toBe(false);
    expect(blocked.status).toBe('blocked');
    killSwitch.release();
  });
});

describe('Orchestrator & NEXUS integration', () => {
  it('routes code execution intents to code_runner and exposes skill instructions', () => {
    const plan = planToolRouting({ text: 'Uruchom skrypt Python i sprawdź wynik' });
    expect(plan.selectedToolIds).toContain('code_runner');
    expect(ORCHESTRATOR_CORE_INSTRUCTIONS).toContain('/summarize');
    expect(ORCHESTRATOR_CORE_INSTRUCTIONS).toContain('/review');
    expect(ORCHESTRATOR_CORE_INSTRUCTIONS).toContain('code_run');
  });

  it('runs @code_runner mention via toolRunner with real execution', async () => {
    const db = new DatabaseSync(':memory:');
    runMigrations(db);
    const steps: string[] = [];
    const res = await runMentionedTools({
      text: '@code_runner\n```python\nprint(21 * 2)\n```',
      attachments: [],
      db,
      emitStep: (s) => steps.push(s.text),
    });
    expect(res.error).toBeUndefined();
    expect(res.contextBlock).toContain('42');
    expect(res.contextBlock).toContain('REAL EXECUTION');
    expect(steps.some((t) => t.includes('42'))).toBe(true);
    db.close();
  });

  it('executes code_run through computerUseService and preserves /upgrade_memory', async () => {
    const db = new DatabaseSync(':memory:');
    runMigrations(db);
    const orch = ensureSystemOrchestrator(db);
    expect(orch.id).toBe('nexus-orchestrator');

    const status = await computerUseService.executeTool({
      agent: orch,
      toolName: 'code_runner_status',
      args: {},
    });
    expect(status.ok).toBe(true);
    expect(status.verified).toBe(true);

    // /upgrade_memory regression smoke check (no LLM configured -> honest fallback)
    const memRes = await runUpgradeMemory({
      db,
      botId: orch.id,
      botName: orch.name,
      routeConfig: {
        botId: orch.id,
        botName: orch.name,
        mode: 'manual',
        primary: null,
        fallbacks: [],
        freePoolIds: [],
        useOpenRouterFreeAuto: false,
        params: { temperature: 0.2, maxTokens: 512 },
      },
    });
    expect(typeof memRes.summary).toBe('string');
    expect(memRes.count).toBeGreaterThanOrEqual(0);
    db.close();
  });
});
