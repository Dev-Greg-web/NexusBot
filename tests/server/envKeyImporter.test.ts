import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { importEnvKeys, parseEnvContent } from '../../shared/security/envKeyImporter.ts';
import { addApiKey, listKeysMeta } from '../../shared/security/secrets.ts';

const tempDirs: string[] = [];
const prevEnv = {
  vault: process.env.NEXUS_VAULT_PATH,
  master: process.env.NEXUS_MASTER_KEY_PATH,
  mode: process.env.NEXUS_RUNTIME_MODE,
};

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-env-import-'));
  tempDirs.push(dir);
  process.env.NEXUS_VAULT_PATH = join(dir, 'vault.enc.json');
  process.env.NEXUS_MASTER_KEY_PATH = join(dir, 'master.key');
  process.env.NEXUS_RUNTIME_MODE = 'local';
});

afterEach(() => {
  if (prevEnv.vault === undefined) delete process.env.NEXUS_VAULT_PATH;
  else process.env.NEXUS_VAULT_PATH = prevEnv.vault;
  if (prevEnv.master === undefined) delete process.env.NEXUS_MASTER_KEY_PATH;
  else process.env.NEXUS_MASTER_KEY_PATH = prevEnv.master;
  if (prevEnv.mode === undefined) delete process.env.NEXUS_RUNTIME_MODE;
  else process.env.NEXUS_RUNTIME_MODE = prevEnv.mode;
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('envKeyImporter', () => {
  it('parses comma-separated, numbered, quoted, exported keys while skipping comments, duplicates, and placeholders', () => {
    const sample = `
      # Comment line
      export GEMINI_API_KEY="AIzaSySecretKeyOne1111, AIzaSySecretKeyTwo2222"
      GEMINI_API_KEY_1='AIzaSySecretKeyThree3333'
      GEMINI_API_KEY_2=AIzaSySecretKeyFour4444 # inline comment
      GEMINI_API_KEY_3=AIzaSySecretKeyTwo2222
      GEMINI_API_KEY_4=<REPLACE_WITH_KEY>
      OPENROUTER_API_KEY=sk-or-v1-alphaAAAA
      OPENROUTER_API_KEY_2="sk-or-v1-betaBBBB"
      GROQ_API_KEY=gsk_groqSecretCCCC
      GROQ_API_KEY_2=
      DATABASE_URL=postgresql://user:pass@neon.tech/db
      S3_ENDPOINT=https://s3.eu-central-003.backblazeb2.com
      R2_BUCKET_NAME=nexus-media
      OLLAMA_BASE_URL=http://127.0.0.1:11434
    `;

    const { keys, detectedInfoVars } = parseEnvContent(sample);
    expect(keys.filter((k) => k.provider === 'gemini').map((k) => k.last4)).toEqual(['1111', '2222', '3333', '4444']);
    expect(keys.filter((k) => k.provider === 'openrouter').map((k) => k.last4)).toEqual(['AAAA', 'BBBB']);
    expect(keys.filter((k) => k.provider === 'groq').map((k) => k.last4)).toEqual(['CCCC']);
    expect(detectedInfoVars).toEqual(['DATABASE_URL', 'OLLAMA_BASE_URL', 'R2_BUCKET_NAME', 'S3_ENDPOINT']);
  });

  it('previews and imports into vault without overwriting existing keys or leaking full secrets', async () => {
    addApiKey('gemini', 'Existing', 'AIzaSySecretKeyOne1111');
    const envText = [
      'GEMINI_API_KEY=AIzaSySecretKeyOne1111,AIzaSySecretKeyTwo2222',
      'GEMINI_API_KEY_3=AIzaSySecretKeyThree3333',
      'GEMINI_API_KEY_4=AIzaSySecretKeyFour4444',
      'OPENROUTER_API_KEY=sk-or-v1-alphaAAAA',
      'GROQ_API_KEY=gsk_groqSecretCCCC',
    ].join('\n');

    const preview = await importEnvKeys(envText, { dryRun: true });
    expect(preview.dryRun).toBe(true);
    expect(preview.summary.gemini).toEqual({ total: 4, newCount: 3, duplicateCount: 1 });
    expect(preview.summary.openrouter).toEqual({ total: 1, newCount: 1, duplicateCount: 0 });
    expect(preview.summary.groq).toEqual({ total: 1, newCount: 1, duplicateCount: 0 });
    expect(listKeysMeta('gemini')).toHaveLength(1);

    const previewJson = JSON.stringify(preview);
    expect(previewJson).not.toContain('AIzaSySecretKeyOne1111');
    expect(previewJson).not.toContain('AIzaSySecretKeyTwo2222');
    expect(previewJson).not.toContain('sk-or-v1-alphaAAAA');
    expect(previewJson).not.toContain('gsk_groqSecretCCCC');

    const applied = await importEnvKeys(envText, { dryRun: false });
    expect(applied.dryRun).toBe(false);
    expect(applied.addedCount).toBe(5);
    expect(applied.skippedCount).toBe(1);
    expect(listKeysMeta('gemini')).toHaveLength(4);
    expect(listKeysMeta('openrouter')).toHaveLength(1);
    expect(listKeysMeta('groq')).toHaveLength(1);

    const appliedJson = JSON.stringify(applied);
    expect(appliedJson).not.toContain('AIzaSySecretKeyFour4444');
    expect(appliedJson).not.toContain('sk-or-v1-alphaAAAA');
    expect(appliedJson).not.toContain('gsk_groqSecretCCCC');
  });
});
