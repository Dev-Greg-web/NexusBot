import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CATALOG_CONNECTOR_SEEDS } from '../../modules/connectors/connectorCatalogSeeds.ts';
import { ensureMcpConnectors } from '../../modules/connectors/seedMcpConnectors.ts';
import { ConnectorRepository } from '../../modules/connectors/connectorRepo.ts';
import { isDeprecatedModelId, migrateDeprecatedModelId } from '../../shared/providers/deprecatedModels.ts';
import { resolveCandidates } from '../../modules/router/routerCandidates.ts';
import { enforceVerifiedActionClaim } from '../../modules/computer-use/actionClaimGuard.ts';
import { checkRepetitionGuard } from '../../shared/providers/repetitionGuard.ts';

function createConnectorsDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE connectors (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      kind TEXT NOT NULL,
      enabled INTEGER DEFAULT 0,
      config_json TEXT DEFAULT '{}',
      secret_keys_json TEXT DEFAULT '[]',
      require_approval INTEGER DEFAULT 1,
      allowed_agents_json TEXT DEFAULT '[]',
      tools_json TEXT DEFAULT '[]',
      status TEXT DEFAULT 'disconnected',
      last_error TEXT,
      last_connected_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  return db;
}

describe('PACK 1 — Critical Functional Fixes', () => {
  it('obsidian-mcp seed uses uvx --python 3.12 mcp-obsidian and auto-migrates legacy npx entry', () => {
    const seed = CATALOG_CONNECTOR_SEEDS.find((s) => s.id === 'obsidian-mcp');
    assert.ok(seed, 'obsidian-mcp seed must exist');
    assert.equal(seed.config.command, 'uvx');
    assert.deepEqual(seed.config.args, ['--python', '3.12', 'mcp-obsidian']);
    assert.ok(seed.secretKeys.includes('OBSIDIAN_API_KEY'));

    const db = createConnectorsDb();
    const repo = new ConnectorRepository(db);
    repo.create({
      id: 'obsidian-mcp',
      name: 'Obsidian MCP',
      kind: 'mcp_stdio',
      enabled: true,
      secretKeys: ['OBSIDIAN_API_KEY'],
      config: { command: 'npx', args: ['-y', 'mcp-obsidian'], envKeys: ['OBSIDIAN_API_KEY'] },
    });

    ensureMcpConnectors(db);
    const updated = repo.getById('obsidian-mcp');
    assert.ok(updated);
    assert.equal(updated.config.command, 'uvx');
    assert.deepEqual(updated.config.args, ['--python', '3.12', 'mcp-obsidian']);
    assert.ok(updated.secretKeys.includes('OBSIDIAN_API_KEY'), 'must preserve saved secret keys');
    db.close();
  });

  it('filters deprecated model gemini-3.5-flash, gemini-3.8-flash, and gemini-2.5-flash and migrates them to gemini-4-hydrogen', async () => {
    assert.equal(isDeprecatedModelId('gemini-3.5-flash'), true);
    assert.equal(isDeprecatedModelId('gemini-3.8-flash'), true);
    assert.equal(isDeprecatedModelId('gemini-1.5-pro'), true);
    assert.equal(isDeprecatedModelId('gemini-1.0-pro'), true);
    assert.equal(isDeprecatedModelId('gemini-2.5-flash'), true);
    assert.equal(isDeprecatedModelId('gemini-2.5-flash-lite'), true);
    assert.equal(isDeprecatedModelId('gemini-4-hydrogen'), false);
    assert.equal(migrateDeprecatedModelId('gemini-3.5-flash'), 'gemini-4-hydrogen');
    assert.equal(migrateDeprecatedModelId('gemini-2.5-flash'), 'gemini-4-hydrogen');

    const candidates = await resolveCandidates(
      {
        mode: 'auto_fallback',
        primary: { provider: 'gemini', modelId: 'gemini-3.5-flash' },
        fallbacks: [{ provider: 'gemini', modelId: 'gemini-1.5-flash' }],
        freePoolIds: [],
        useOpenRouterFreeAuto: false,
      },
      5,
    );
    assert.ok(candidates.every((c) => !isDeprecatedModelId(c.modelId)));
    assert.equal(candidates[0]?.modelId, 'gemini-4-hydrogen');
  });

  it('actionClaimGuard blocks simulated generation and gflow-preview.internal without verified tool', () => {
    const res = enforceVerifiedActionClaim({
      userIntentText: 'Wygeneruj grafikę kota w Google Flow',
      assistantReply: 'Oto wynik (Symulacja generacji obrazu): https://gflow-preview.internal/cat.png',
      executedTools: [],
    });
    assert.equal(res.allowed, false);
    assert.equal(res.blockedReason, 'SIMULATED_ACTION_FORBIDDEN');
    assert.match(res.text, /mcp_google-flow_flow_generate_image/);

    const allowedWithProof = enforceVerifiedActionClaim({
      userIntentText: 'Wygeneruj grafikę kota w Google Flow',
      assistantReply: 'Gotowe, wygenerowałem grafikę w pliku cat.png.',
      executedTools: [{ toolName: 'mcp_google-flow_flow_generate_image', ok: true, verified: true }],
    });
    assert.equal(allowedWithProof.allowed, true);
  });

  it('repetitionGuard does not abort valid HTML code with 5 repeated form-group blocks', () => {
    const fields = Array.from({ length: 5 }, (_, i) => [
      '  <div class="form-group">',
      `    <label for="f${i}">Pole ${i}</label>`,
      `    <input id="f${i}" type="text" class="form-control" />`,
      '  </div>',
    ].join('\n')).join('\n');
    const html = `\`\`\`html\n<form>\n${fields}\n</form>\n\`\`\``;
    const guard = checkRepetitionGuard(html);
    assert.equal(guard.hit, false);
  });

  it('presentation_engine.py _strip_leading_num prevents double numbering like 1. 1.', () => {
    const scriptDir = path.resolve(process.cwd(), 'scripts');
    const pyCode = `
import sys
sys.path.insert(0, r"${scriptDir}")
from presentation_engine import _strip_leading_num
samples = ["1. Konwersacja", "2) Analiza", "3 - Planowanie", "Wdrożenie"]
out = [f"{i + 1}. {_strip_leading_num(s)}" for i, s in enumerate(samples)]
assert out == ["1. Konwersacja", "2. Analiza", "3. Planowanie", "4. Wdrożenie"], out
print("OK")
`;
    const result = execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', pyCode], {
      encoding: 'utf8',
    }).trim();
    assert.equal(result, 'OK');
  });
});
