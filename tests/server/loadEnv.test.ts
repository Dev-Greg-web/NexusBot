import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadDotEnvFile, validateStartupEnv } from '../../shared/config/loadEnv.ts';

describe('loadDotEnvFile & validateStartupEnv', () => {
  const dirs: string[] = [];
  const originalKey = process.env.NEXUS_TEST_DOTENV_VAR;

  afterEach(() => {
    if (originalKey === undefined) delete process.env.NEXUS_TEST_DOTENV_VAR;
    else process.env.NEXUS_TEST_DOTENV_VAR = originalKey;
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it('loads .env variables without overwriting existing process.env entries', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-env-'));
    dirs.push(dir);
    const envFile = path.join(dir, '.env');
    writeFileSync(envFile, 'NEXUS_TEST_DOTENV_VAR=from_file\n', 'utf8');

    delete process.env.NEXUS_TEST_DOTENV_VAR;
    expect(loadDotEnvFile(envFile)).toBe(true);
    expect(process.env.NEXUS_TEST_DOTENV_VAR).toBe('from_file');

    process.env.NEXUS_TEST_DOTENV_VAR = 'already_set';
    expect(loadDotEnvFile(envFile)).toBe(true);
    expect(process.env.NEXUS_TEST_DOTENV_VAR).toBe('already_set');
  });

  it('passes in local mode without DATABASE_URL and throws clear error in cloud mode when missing', () => {
    expect(() => validateStartupEnv({ NEXUS_RUNTIME_MODE: 'local' })).not.toThrow();

    expect(() => validateStartupEnv({ NEXUS_RUNTIME_MODE: 'cloud' })).toThrow(
      /Missing required environment variable\(s\):[\s\S]*DATABASE_URL[\s\S]*NEXUS_ADMIN_PASSWORD or NEXUS_API_TOKEN/,
    );

    expect(() =>
      validateStartupEnv({
        NEXUS_RUNTIME_MODE: 'cloud',
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
        NEXUS_API_TOKEN: 'token-value',
      }),
    ).not.toThrow();
  });
});
