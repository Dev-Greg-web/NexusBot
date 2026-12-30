import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';
import { closeDatabase } from './shared/database/db/connection.ts';

// Keep test-side SQLite and secret vault mutations away from the user's
// persisted data/nexus.db, .nexus-secrets.enc.json, and .nexus-master.key.
const testIsoDir = mkdtempSync(path.join(os.tmpdir(), `nexus-vitest-${process.pid}-`));
process.env.NEXUS_DB_PATH = ':memory:';
if (!process.env.NEXUS_VAULT_PATH) {
  process.env.NEXUS_VAULT_PATH = path.join(testIsoDir, 'vault.enc.json');
}
if (!process.env.NEXUS_MASTER_KEY_PATH) {
  process.env.NEXUS_MASTER_KEY_PATH = path.join(testIsoDir, 'master.key');
}
if (!process.env.NEXUS_COMPANION_TOKEN_PATH) {
  process.env.NEXUS_COMPANION_TOKEN_PATH = path.join(testIsoDir, 'companion.token');
}

afterAll(() => {
  closeDatabase();
  try {
    rmSync(testIsoDir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup of test isolation temp directory
  }
});
