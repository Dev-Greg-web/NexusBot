import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { formatSchemaHint, validateToolArgs } from '../../modules/computer-use/toolSchemaValidator.ts';
import { PRESENTATION_TOOLS } from '../../modules/presentations/presentationTools.ts';
import { verifyDocxFile, verifyTaskResult } from '../../modules/tasks/taskVerifier.ts';

const COMPUTER_KEY_SCHEMA = {
  type: 'object',
  properties: {
    keys: { type: 'string', description: 'например ctrl+c или return' },
  },
  required: ['keys'],
};

const COMPUTER_WAIT_SCHEMA = {
  type: 'object',
  properties: {
    ms: { type: 'integer', minimum: 0, maximum: 120000 },
  },
};

function createTestDocx(targetPath: string, text: string): void {
  const ps = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path $env:DOCX_OUT) { Remove-Item -Force $env:DOCX_OUT }
$zip = [System.IO.Compression.ZipFile]::Open($env:DOCX_OUT, 'Create')
try {
  $entry = $zip.CreateEntry('word/document.xml')
  $sw = New-Object System.IO.StreamWriter($entry.Open())
  try {
    $sw.Write('<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>' + $env:DOCX_TEXT + '</w:t></w:r></w:p></w:body></w:document>')
  } finally { $sw.Dispose() }
} finally { $zip.Dispose() }
`;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    env: { ...process.env, DOCX_OUT: targetPath, DOCX_TEXT: text },
  });
}

describe('MCP tool schema validator', () => {
  it('formats compact schema hints with required markers', () => {
    expect(formatSchemaHint(COMPUTER_KEY_SCHEMA)).toBe('{keys*:string}');
    expect(formatSchemaHint(COMPUTER_WAIT_SCHEMA)).toBe('{ms:integer}');
  });

  it('accepts valid computer_key arguments', () => {
    expect(validateToolArgs(COMPUTER_KEY_SCHEMA, { keys: 'return' }).valid).toBe(true);
    expect(validateToolArgs(COMPUTER_KEY_SCHEMA, { keys: 'f12' }).valid).toBe(true);
    expect(validateToolArgs(COMPUTER_KEY_SCHEMA, { keys: 'ctrl+s' }).valid).toBe(true);
  });

  it('rejects {key: "return"} and reports exact required schema', () => {
    const res = validateToolArgs(COMPUTER_KEY_SCHEMA, { key: 'return' });
    expect(res.valid).toBe(false);
    expect(res.errors.join(' ')).toMatch(/Missing required parameter "keys"/);
    expect(res.errors.join(' ')).toMatch(/Unknown parameter "key"/);
    expect(res.schemaHint).toBe('{keys*:string}');
  });

  it('rejects {keys: ["return"]} array type mismatch', () => {
    const res = validateToolArgs(COMPUTER_KEY_SCHEMA, { keys: ['return'] });
    expect(res.valid).toBe(false);
    expect(res.errors.join(' ')).toMatch(/expected string, received array/);
  });

  it('rejects invalid computer_wait parameters and bounds', () => {
    expect(validateToolArgs(COMPUTER_WAIT_SCHEMA, { ms: 1500 }).valid).toBe(true);
    expect(validateToolArgs(COMPUTER_WAIT_SCHEMA, { seconds: 2 }).valid).toBe(false);
    expect(validateToolArgs(COMPUTER_WAIT_SCHEMA, { ms: -5 }).valid).toBe(false);
    expect(validateToolArgs(COMPUTER_WAIT_SCHEMA, { ms: 1.5 }).valid).toBe(false);
  });
});

describe('Canonical Presentation Engine tool contract', () => {
  const createSchema = PRESENTATION_TOOLS.find((tool) => tool.name === 'presentation_create')!.inputSchema;
  const validSpec = {
    title: 'Rollout plan',
    plan: { topic: 'Rollout', coreThesis: 'Pilot first, then expand.', audience: 'Leads' },
    slides: [
      { layout: 'comparison', title: 'Choose a path', columns: [
        { heading: 'Big launch', points: ['Fast exposure'] },
        { heading: 'Phased pilot', points: ['Measured learning'] },
      ] },
    ],
  };

  it('accepts the canonical nested title/plan/slides and comparison column contract', () => {
    expect(validateToolArgs(createSchema, { outputPath: 'deck.pptx', spec: validSpec, applyEffects: false }).valid).toBe(true);
  });

  it('accepts the canonical split section names and string bullet arrays', () => {
    const spec = { ...validSpec, slides: [{ layout: 'split', title: 'Two sides', leftTitle: 'Context', leftBullets: ['A specific fact'], rightTitle: 'Impact', rightBullets: ['A concrete consequence'] }] };
    expect(validateToolArgs(createSchema, { outputPath: 'deck.pptx', spec, applyEffects: false }).valid).toBe(true);
  });

  it('requires outputPath, complete spec, and explicit applyEffects', () => {
    const result = validateToolArgs(createSchema, { outputPath: 'deck.pptx', spec: validSpec });
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toContain('Missing required parameter "applyEffects"');
  });

  it('rejects unsupported top-level create fields instead of dropping them', () => {
    const result = validateToolArgs(createSchema, { outputPath: 'deck.pptx', spec: validSpec, applyEffects: false, extra: true });
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toContain('Unknown parameter "extra"');
  });

  it('rejects missing plan, missing comparison points, aliases, and invalid layouts before dispatch', () => {
    const missingPlan = validateToolArgs(createSchema, { outputPath: 'deck.pptx', spec: { title: 'X', slides: validSpec.slides } });
    const missingPoints = validateToolArgs(createSchema, { outputPath: 'deck.pptx', spec: { ...validSpec, slides: [{ layout: 'comparison', title: 'X', columns: [{ heading: 'One', points: [] }, { heading: 'Two', points: ['Point'] }] }] } });
    const alias = validateToolArgs(createSchema, { outputPath: 'deck.pptx', spec: { ...validSpec, slides: [{ layout: 'split', title: 'X', leftHeading: 'A', leftContent: ['B'] }] } });
    const badLayout = validateToolArgs(createSchema, { outputPath: 'deck.pptx', spec: { ...validSpec, slides: [{ layout: 'unknown', title: 'X' }] } });
    expect(missingPlan.valid).toBe(false);
    expect(missingPoints.valid).toBe(false);
    expect(alias.valid).toBe(false);
    expect(alias.errors.join(' ')).toContain('leftHeading');
    expect(badLayout.valid).toBe(false);
  });
});

describe('DOCX & strict task outcome verification', () => {
  it('rejects plain UTF-8 text disguised as .docx and validates real OOXML DOCX', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-docx-test-'));
    try {
      const fakeDocx = path.join(dir, 'fake.docx');
      writeFileSync(fakeDocx, 'Computer Use Works', 'utf8');
      const fakeRes = verifyDocxFile(fakeDocx, 'Computer Use Works');
      expect(fakeRes.valid).toBe(false);
      expect(fakeRes.reason).toMatch(/ZIP header/i);

      const realDocx = path.join(dir, 'real.docx');
      createTestDocx(realDocx, 'Computer Use Works');
      const realRes = verifyDocxFile(realDocx, 'Computer Use Works');
      expect(realRes.valid).toBe(true);
      expect(realRes.extractedText).toContain('Computer Use Works');

      const mismatchRes = verifyDocxFile(realDocx, 'Different Text');
      expect(mismatchRes.valid).toBe(false);
      expect(mismatchRes.reason).toMatch(/does not contain/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prevents false COMPLETED when a .docx is invalid or a Computer Use action failed', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'nexus-verify-test-'));
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(`
        CREATE TABLE computer_use_logs (task_id TEXT, tool_name TEXT, status TEXT, verified INTEGER, error TEXT, created_at TEXT);
        CREATE TABLE task_artifacts (id TEXT, run_id TEXT, kind TEXT, label TEXT, content TEXT, created_at TEXT);
        CREATE TABLE tasks (id TEXT, verified_at TEXT, updated_at TEXT);
      `);
      const fakeDocx = path.join(dir, 'Test-AI.docx');
      writeFileSync(fakeDocx, 'Computer Use Works', 'utf8');
      db.prepare('INSERT INTO computer_use_logs VALUES (?, ?, ?, ?, ?, ?)').run(
        't-1',
        'computer_key',
        'error',
        0,
        'Invalid input',
        new Date().toISOString(),
      );

      const result = verifyTaskResult(
        db,
        {
          id: 't-1',
          agentId: 'a-1',
          prompt: 'Create Test-AI.docx',
          status: 'running',
          payload: { expectedFiles: [fakeDocx], expectedText: 'Computer Use Works' },
          priority: 1,
          attempt: 1,
          maxAttempts: 3,
          availableAt: Date.now(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'r-1',
          taskId: 't-1',
          agentId: 'a-1',
          status: 'running',
          outputText: 'Task completed!',
          startedAt: new Date().toISOString(),
        },
        'Task completed!',
      );
      expect(result.verified).toBe(false);
      expect(result.outcomeState).toBe('PARTIALLY_COMPLETED');
      expect(result.evidence.some((e) => e.kind === 'docx' && !e.passed)).toBe(true);
      expect(result.evidence.some((e) => e.kind === 'computer_use' && !e.passed)).toBe(true);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
