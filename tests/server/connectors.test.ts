import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, initDatabase } from '../../shared/database/db/connection.ts';
import {
  clearMasterKeyCache,
  deleteConnectorSecrets,
  getConnectorSecret,
  listConnectorSecretNames,
  setConnectorSecret,
} from '../../shared/security/secrets.ts';
import { parseSkillMarkdown } from '../../modules/skills/customSkillRepo.ts';
import { createAppServer } from '../../apps/backend/index.ts';

describe('Connectors & Custom Skills (Sprint 4)', () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-conn-test-'));
    dbPath = path.join(tmpDir, 'test.sqlite');
    process.env.NEXUS_MASTER_KEY_PATH = path.join(tmpDir, '.master.key');
    process.env.NEXUS_VAULT_PATH = path.join(tmpDir, '.secrets.enc.json');
    clearMasterKeyCache();
    initDatabase(dbPath);
  });

  afterEach(() => {
    closeDatabase();
    clearMasterKeyCache();
    delete process.env.NEXUS_MASTER_KEY_PATH;
    delete process.env.NEXUS_VAULT_PATH;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('stores, reads, lists names only, and deletes connector secrets in encrypted vault', () => {
    setConnectorSecret('conn-1', 'API_TOKEN', 'super-secret-value-123');
    expect(getConnectorSecret('conn-1', 'API_TOKEN')).toBe('super-secret-value-123');
    expect(listConnectorSecretNames('conn-1')).toEqual(['API_TOKEN']);
    expect(JSON.stringify(listConnectorSecretNames('conn-1'))).not.toContain('super-secret-value-123');

    deleteConnectorSecrets('conn-1');
    expect(getConnectorSecret('conn-1', 'API_TOKEN')).toBeNull();
    expect(listConnectorSecretNames('conn-1')).toEqual([]);
  });

  it('imports Claude Desktop mcpServers JSON without leaking secrets into GET /api/connectors', async () => {
    const server = createAppServer(dbPath);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const authRes = await fetch(`${baseUrl}/api/auth/session`, { method: 'POST' });
      const authData = (await authRes.json()) as { csrfToken?: string };
      const cookie = authRes.headers.get('set-cookie')?.split(';')[0] ?? '';
      const headers = {
        'Content-Type': 'application/json',
        Cookie: cookie,
        ...(authData.csrfToken ? { 'X-Nexus-Csrf': authData.csrfToken } : {}),
      };

      const impRes = await fetch(`${baseUrl}/api/connectors/import-json`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mcpServers: {
            github: {
              command: 'npx',
              args: ['-y', '@modelcontextprotocol/server-github'],
              env: { GITHUB_TOKEN: 'ghp_top_secret_token' },
            },
          },
        }),
      });
      expect(impRes.status).toBe(201);

      const listRes = await fetch(`${baseUrl}/api/connectors`, { headers: { Cookie: cookie } });
      const listText = await listRes.text();
      expect(listRes.status).toBe(200);
      expect(listText).toContain('GITHUB_TOKEN');
      expect(listText).not.toContain('ghp_top_secret_token');

      const blockedRes = await fetch(`${baseUrl}/api/connectors`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'LocalBlocked',
          kind: 'mcp_http',
          config: { url: 'http://127.0.0.1:9999/mcp', allowLocalhost: false },
        }),
      });
      expect(blockedRes.status).toBe(400);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('parses SKILL.md frontmatter and instructions body', () => {
    const parsed = parseSkillMarkdown(`---
name: YouTube Script
command: /yt-script
description: Generate Reels/YouTube script
tools: [web_search, doc_create]
---
Write a high-retention hook in the first 3 seconds.`);
    expect(parsed.name).toBe('YouTube Script');
    expect(parsed.command).toBe('/yt-script');
    expect(parsed.tools).toEqual(['web_search', 'doc_create']);
    expect(parsed.instructions).toContain('high-retention hook');
  });
});
