import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  generateArtifactContentWithAi,
  validateArtifactSpecContent,
  type ArtifactPhase,
} from '../../../modules/artifacts/artifactContentGenerator.ts';
import { generateArtifact } from '../../../modules/artifacts/artifactService.ts';
import { listArtifactThemes, type ArtifactFormat, type ArtifactSpec } from '../../../modules/artifacts/artifactThemes.ts';

const VALID_FORMATS = new Set<ArtifactFormat>(['pdf', 'docx', 'xlsx', 'pptx', 'html', 'md']);

function writeSse(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function handleArtifactRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>,
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void,
): Promise<boolean> {
  if (req.method === 'GET' && pathname === '/api/artifacts/themes') {
    sendJson(res, 200, { ok: true, themes: listArtifactThemes() });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/artifacts/generate') {
    const body = await readJsonBody(req);
    const topic = String(body.topic ?? '').trim();
    const format = String(body.format ?? 'pdf').toLowerCase() as ArtifactFormat;
    if (topic.length < 3) {
      sendJson(res, 400, { ok: false, error: 'Pole „Temat” musi mieć minimum 3 znaki.' });
      return true;
    }
    if (!VALID_FORMATS.has(format)) {
      sendJson(res, 400, { ok: false, error: `Nieobsługiwany format: ${format}` });
      return true;
    }

    const baseSpec: ArtifactSpec = {
      topic,
      format,
      title: String(body.title ?? topic).trim(),
      subtitle: typeof body.subtitle === 'string' ? body.subtitle.trim() : undefined,
      theme: typeof body.theme === 'string' ? body.theme.trim() : 'auto',
      language: typeof body.language === 'string' ? body.language.trim() : 'pl',
      targetPages: typeof body.targetPages === 'number' && Number.isFinite(body.targetPages) ? body.targetPages : undefined,
      xlsxScope: body.xlsxScope === 'compact' || body.xlsxScope === 'standard' || body.xlsxScope === 'full' ? body.xlsxScope : 'standard',
      includeSources: body.includeSources !== false,
      includeFooter: body.includeFooter !== false,
      footerText: typeof body.footerText === 'string' ? body.footerText.trim() : undefined,
      watermark: body.watermark && typeof body.watermark === 'object' ? (body.watermark as ArtifactSpec['watermark']) : undefined,
      kpis: Array.isArray(body.kpis) ? (body.kpis as ArtifactSpec['kpis']) : undefined,
      sections: Array.isArray(body.sections) ? (body.sections as ArtifactSpec['sections']) : undefined,
      tables: Array.isArray(body.tables) ? (body.tables as ArtifactSpec['tables']) : undefined,
      charts: Array.isArray(body.charts) ? (body.charts as ArtifactSpec['charts']) : undefined,
      cards: Array.isArray(body.cards) ? (body.cards as ArtifactSpec['cards']) : undefined,
      roadmap: Array.isArray(body.roadmap) ? (body.roadmap as ArtifactSpec['roadmap']) : undefined,
      sources: Array.isArray(body.sources) ? (body.sources as ArtifactSpec['sources']) : undefined,
    };

    const wantStream = body.stream === true || String(req.headers.accept ?? '').includes('text/event-stream');
    if (wantStream) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
    }

    const onPhase = (phase: ArtifactPhase, detail?: string) => {
      if (wantStream) writeSse(res, 'phase', { phase, detail });
    };

    let finalSpec = baseSpec;
    let aiModel: string | undefined;
    let sourcesCount: number | undefined = baseSpec.sources?.length;

    const preferredProvider = typeof body.provider === 'string' && body.provider.trim() ? body.provider.trim() : undefined;
    const preferredModelId = typeof body.modelId === 'string' && body.modelId.trim() ? body.modelId.trim() : undefined;

    const alreadyPopulated = validateArtifactSpecContent(baseSpec).ok;
    if (!alreadyPopulated) {
      const aiRes = await generateArtifactContentWithAi(baseSpec, {
        onPhase,
        preferredProvider,
        preferredModelId,
      });
      if (!aiRes.ok) {
        const failPayload = { ok: false, error: aiRes.error };
        if (wantStream) {
          writeSse(res, 'result', failPayload);
          res.end();
        } else {
          sendJson(res, 422, failPayload);
        }
        return true;
      }
      finalSpec = aiRes.spec;
      aiModel = aiRes.modelId;
      sourcesCount = aiRes.sourcesCount;
    } else {
      onPhase('charts', 'Przygotowuję dane i wykresy…');
    }

    const result = await generateArtifact(finalSpec, {
      allowAllUserDirs: false,
      onPhase,
      aiModel,
      sourcesCount,
    });
    if (wantStream) {
      writeSse(res, 'result', result);
      res.end();
    } else {
      sendJson(res, result.ok ? 200 : 422, result);
    }
    return true;
  }

  return false;
}
