import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleMemoryRoutes } from '../../apps/backend/routes/memoryRoutes.ts';
import { handleTaskRoutes } from '../../apps/backend/routes/taskRoutes.ts';
import { handleProactiveRoutes } from '../../apps/backend/routes/proactiveRoutes.ts';
import { handleConnectorRoutes } from '../../modules/connectors/connectorRoutes.ts';
import { verifyDocxFile, verifyPptxFile, verifyXlsxFile } from '../../modules/tasks/taskVerifier.ts';
import { buildZipBuffer } from '../../modules/media/vault/mediaArchiveBuilder.ts';
import { loadEncryptedVoiceprint, saveEncryptedVoiceprint } from '../../modules/nexus-live/voiceprintStore.ts';
import { acceptProposal } from '../../modules/proactive/proactiveProposalExecutor.ts';
import { ProactivePulseRepository } from '../../modules/proactive/proactivePulseRepo.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { handleGeminiStudioRoutes } from '../../modules/motion-studio/geminiStudioRoutes.ts';

function mockRes() {
  let status = 200;
  let body = '';
  const res = {
    writableEnded: false,
    writeHead(s: number) { status = s; },
    flushHeaders() {},
    write(chunk: string) { body += chunk; return true; },
    end(chunk?: string) { if (chunk) body += chunk; this.writableEnded = true; },
  } as unknown as ServerResponse;
  return { res, getStatus: () => status, getJson: () => (body ? JSON.parse(body) : null) };
}

describe('Sprint 3 Dual-Mode Cloud, Pure Node ZIP, Voiceprint Encryption, Idempotency & Async 202', () => {
  const prevMode = process.env.NEXUS_RUNTIME_MODE;
  afterEach(() => {
    if (prevMode === undefined) delete process.env.NEXUS_RUNTIME_MODE;
    else process.env.NEXUS_RUNTIME_MODE = prevMode;
  });

  it('returns 503 unavailable_in_cloud on memoryRoutes, taskRoutes, proactiveRoutes, and connectorRoutes in cloud mode', async () => {
    process.env.NEXUS_RUNTIME_MODE = 'cloud';
    const readJson = async () => ({});
    const req = new EventEmitter() as IncomingMessage;
    const sendJson = (r: ServerResponse, s: number, p: unknown) => { r.writeHead(s); r.end(JSON.stringify(p)); };

    const m1 = mockRes();
    await handleMemoryRoutes('GET', '/api/memory', req, m1.res, readJson, sendJson);
    expect(m1.getStatus()).toBe(503);
    expect(m1.getJson().status).toBe('unavailable_in_cloud');

    const m2 = mockRes();
    await handleTaskRoutes('GET', '/api/tasks', req, m2.res, readJson, sendJson);
    expect(m2.getStatus()).toBe(503);
    expect(m2.getJson().status).toBe('unavailable_in_cloud');

    const m3 = mockRes();
    await handleProactiveRoutes('GET', '/api/triggers', req, m3.res, readJson, sendJson);
    expect(m3.getStatus()).toBe(503);
    expect(m3.getJson().status).toBe('unavailable_in_cloud');

    const m4 = mockRes();
    await handleConnectorRoutes('POST', '/api/connectors', req, m4.res, async () => ({ name: 'x', kind: 'mcp_stdio' }), sendJson);
    expect(m4.getStatus()).toBe(503);
    expect(m4.getJson().status).toBe('unavailable_in_cloud');
  });

  it('verifies .docx, .pptx, and .xlsx in pure Node.js without PowerShell', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-zip-test-'));
    try {
      const docxPath = path.join(dir, 'sample.docx');
      fs.writeFileSync(docxPath, buildZipBuffer([
        { name: 'word/document.xml', data: Buffer.from('<w:document><w:p><w:t>Raport NEXUS 2027</w:t></w:p></w:document>') },
      ]));
      const docxRes = verifyDocxFile(docxPath, 'Raport NEXUS 2027');
      expect(docxRes.valid).toBe(true);

      const pptxPath = path.join(dir, 'sample.pptx');
      fs.writeFileSync(pptxPath, buildZipBuffer([
        { name: 'ppt/slides/slide1.xml', data: Buffer.from('<p:sld><a:t>Slajd pierwszy</a:t></p:sld>') },
        { name: 'ppt/slides/slide2.xml', data: Buffer.from('<p:sld><a:t>Slajd drugi</a:t></p:sld>') },
      ]));
      const pptxRes = verifyPptxFile(pptxPath, 'Slajd drugi');
      expect(pptxRes.valid).toBe(true);
      expect(pptxRes.slideCount).toBe(2);

      const xlsxPath = path.join(dir, 'sample.xlsx');
      fs.writeFileSync(xlsxPath, buildZipBuffer([
        { name: 'xl/workbook.xml', data: Buffer.from('<workbook/>') },
        { name: 'xl/worksheets/sheet1.xml', data: Buffer.from('<worksheet/>') },
      ]));
      const xlsxRes = verifyXlsxFile(xlsxPath);
      expect(xlsxRes.valid).toBe(true);
      expect(xlsxRes.sheetCount).toBe(1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('encrypts owner-voiceprint and auto-migrates legacy plaintext JSON', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-vp-test-'));
    const vpPath = path.join(dir, 'owner-voiceprint.json');
    try {
      const legacy = { embedding: [0.1, 0.2, 0.3], sampleRate: 16000 };
      fs.writeFileSync(vpPath, JSON.stringify(legacy), 'utf8');

      const loaded = loadEncryptedVoiceprint<typeof legacy>(vpPath);
      expect(loaded?.embedding).toEqual([0.1, 0.2, 0.3]);

      const onDisk = JSON.parse(fs.readFileSync(vpPath, 'utf8')) as Record<string, unknown>;
      expect(onDisk.encrypted).toBe(true);
      expect(onDisk.embedding).toBeUndefined();

      saveEncryptedVoiceprint(vpPath, { embedding: [0.4, 0.5] });
      expect(loadEncryptedVoiceprint<typeof legacy>(vpPath)?.embedding).toEqual([0.4, 0.5]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('acceptProposal is idempotent across duplicate calls', () => {
    const db = getDatabase();
    const repo = new ProactivePulseRepository(db);
    const prop = repo.createProposal({
      senderAgentId: 'nexus-orchestrator',
      kind: 'automation_hint',
      title: 'Idempotent Test Proposal',
      message: 'Test body',
      proposedActionType: 'create_skill',
      proposedPayload: {},
      signalIds: [],
    });
    try {
      const r1 = acceptProposal(db, prop.id);
      expect(r1.ok).toBe(true);
      const r2 = acceptProposal(db, prop.id);
      expect(r2.ok).toBe(true);
      expect((r2 as { alreadyProcessed?: boolean }).alreadyProcessed).toBe(true);
      const count = db.prepare('SELECT COUNT(*) AS cnt FROM custom_skills WHERE name = ?').get('Idempotent Test Proposal') as { cnt: number };
      expect(Number(count.cnt)).toBe(1);
    } finally {
      db.prepare('DELETE FROM custom_skills WHERE name = ?').run('Idempotent Test Proposal');
      db.prepare('DELETE FROM proactive_proposals WHERE id = ?').run(prop.id);
    }
  });

  it('returns 202 Accepted with jobId for POST /api/motion/gemini-web/start', async () => {
    const workflowMod = await import('../../modules/integrations/gemini/geminiStudioWorkflow.ts');
    const spy = vi.spyOn(workflowMod, 'startGeminiWebWorkflow').mockResolvedValue({
      projectId: 'p1',
      stage: 'done',
    } as never);
    try {
      const m = mockRes();
      const req = new EventEmitter() as IncomingMessage;
      const sendJson = (r: ServerResponse, s: number, p: unknown) => { r.writeHead(s); r.end(JSON.stringify(p)); };
      await handleGeminiStudioRoutes(
        'POST',
        '/api/motion/gemini-web/start',
        req,
        m.res,
        async () => ({ topic: 'Test video async', aspectRatio: '9:16', durationSec: 15, stylePreset: 'apple_keynote', musicMode: 'music_library' }),
        sendJson,
      );
      expect(m.getStatus()).toBe(202);
      expect(m.getJson().accepted).toBe(true);
      expect(typeof m.getJson().jobId).toBe('string');
    } finally {
      spy.mockRestore();
    }
  });
});
