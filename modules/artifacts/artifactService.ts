import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolvePythonBin } from '../../shared/utils/pythonBin.ts';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { runProcessAsync } from '../../shared/runtime/asyncExec.ts';
import { parsePythonJsonOutput } from '../presentations/presentationEngineRunner.ts';
import { executePresentationTool } from '../presentations/presentationService.ts';
import { renderArtifactHtml, renderArtifactMarkdown } from './artifactHtmlMdRenderer.ts';
import { buildArtifactPptxArgs } from './artifactPptxSpec.ts';
import { verifyInteractiveHtml } from './htmlQualityGate.ts';
import { registerArtifactInVault as registerInVault, verifyGeneratedPdf } from './artifactVaultHelper.ts';
import { validateArtifactSpecContent, type ArtifactPhase } from './artifactContentGenerator.ts';
import {
  buildAutoFooterText,
  resolveArtifactLayout,
  type ArtifactFormat,
  type ArtifactLayoutChoice,
  type ArtifactSpec,
} from './artifactThemes.ts';

export interface ArtifactGenerateResult {
  ok: boolean;
  format: ArtifactFormat;
  path?: string;
  bytes?: number;
  pageCount?: number;
  chars?: number;
  mediaAssetId?: string;
  themeId: string;
  heroVariant: string;
  sectionVariant: string;
  cardsVariant: string;
  engine?: string;
  aiModel?: string;
  sourcesCount?: number;
  overflows?: Array<{ page: number; scrollH: number; clientH: number; overflowPx: number }>;
  error?: string;
}

function defaultOutputPath(spec: ArtifactSpec, baseDir: string): string {
  const safeSlug = (spec.title || spec.topic || 'artifact')
    .toLowerCase()
    .replace(/[^a-z0-9ąćęłńóśźż_-]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'artifact';
  return path.join(baseDir, `${safeSlug}_${Date.now()}.${spec.format}`);
}

export async function generateArtifact(
  rawSpec: ArtifactSpec,
  opts: {
    approvedDirs?: string[];
    allowAllUserDirs?: boolean;
    usedSignatures?: Set<string>;
    signal?: AbortSignal;
    onPhase?: (phase: ArtifactPhase, detail?: string) => void;
    aiModel?: string;
    sourcesCount?: number;
  } = {},
): Promise<ArtifactGenerateResult> {
  killSwitch.assertAuthorized();
  const format = rawSpec.format;
  const layout: ArtifactLayoutChoice = resolveArtifactLayout(
    rawSpec.topic || rawSpec.title,
    rawSpec.theme,
    { usedSignatures: opts.usedSignatures },
  );
  const title = (rawSpec.title || rawSpec.topic || 'Raport').trim();
  const includeFooter = rawSpec.includeFooter !== false;
  const includeSources = rawSpec.includeSources !== false;
  const footerText = rawSpec.footerText?.trim() || buildAutoFooterText(title, rawSpec.language);

  const enriched: ArtifactSpec = {
    ...rawSpec,
    title,
    theme: layout.themeId,
    heroVariant: rawSpec.heroVariant ?? layout.heroVariant,
    sectionVariant: rawSpec.sectionVariant ?? layout.sectionVariant,
    cardsVariant: rawSpec.cardsVariant ?? layout.cardsVariant,
    includeFooter,
    includeSources,
    footerText,
  };

  const isCloud = getRuntimeConfig().isCloud;
  const defaultDir = isCloud
    ? path.join(os.tmpdir(), 'nexus-artifacts')
    : path.resolve(process.env.NEXUS_DATA_DIR?.trim() || path.resolve(process.cwd(), 'data'), 'artifacts');
  mkdirSync(defaultDir, { recursive: true });
  const approvedDirs = opts.approvedDirs && opts.approvedDirs.length > 0 ? opts.approvedDirs : [defaultDir];
  const rawOutPath = rawSpec.outputPath?.trim() || defaultOutputPath(enriched, approvedDirs[0]);
  const outPath = validateApprovedPath(rawOutPath, approvedDirs, { allowAllUserDirs: opts.allowAllUserDirs });
  mkdirSync(path.dirname(outPath), { recursive: true });
  const cleanupCloudTemp = () => {
    if (isCloud && outPath.startsWith(os.tmpdir())) {
      try { rmSync(outPath, { force: true }); } catch { /* noop */ }
    }
  };

  const baseMeta = {
    format,
    themeId: layout.themeId,
    heroVariant: enriched.heroVariant!,
    sectionVariant: enriched.sectionVariant!,
    cardsVariant: enriched.cardsVariant!,
  };

  try {
    const contentCheck = validateArtifactSpecContent(enriched);
    if (!contentCheck.ok) {
      return { ok: false, error: contentCheck.error, ...baseMeta };
    }

    opts.onPhase?.('rendering', `Składam plik ${format.toUpperCase()}…`);

    if (format === 'html' || format === 'md') {
      const content = format === 'html' ? renderArtifactHtml(enriched, layout) : renderArtifactMarkdown(enriched, layout);
      if (format === 'html' && enriched.interactiveHtml?.trim()) {
        const qa = verifyInteractiveHtml(content, enriched.topic || title);
        if (!qa.ok) {
          return { ok: false, error: `HTML quality gate failed: ${qa.errors.join(' ')}`, ...baseMeta };
        }
      }
      writeFileSync(outPath, content, 'utf8');
      const bytes = statSync(outPath).size;
      const vaultRes = await registerInVault(outPath, format, title);
      cleanupCloudTemp();
      if (!vaultRes.ok && isCloud) {
        return { ok: false, error: `Nie udało się zapisać artefaktu w Media Vault: ${vaultRes.error}`, ...baseMeta };
      }
      opts.onPhase?.('done', 'Gotowe');
      return {
        ok: bytes > 0, path: outPath, bytes, chars: contentCheck.chars,
        mediaAssetId: vaultRes.ok ? vaultRes.mediaAssetId : undefined, engine: 'native',
        aiModel: opts.aiModel, sourcesCount: opts.sourcesCount, ...baseMeta,
      };
    }

    if (format === 'pptx') {
      const presArgs = buildArtifactPptxArgs({
        outputPath: outPath,
        spec: enriched,
        layout,
        title,
        includeSources,
        includeFooter,
        footerText,
      });
      const presRes = await executePresentationTool(
        'presentation_create',
        presArgs,
        approvedDirs,
        { allowAllUserDirs: opts.allowAllUserDirs },
      );
      if (!presRes.ok) {
        return { ok: false, error: presRes.error ?? 'PPTX generation failed.', ...baseMeta };
      }
      const bytes = existsSync(outPath) ? statSync(outPath).size : 0;
      const existingAssetId = typeof (presRes.raw as { mediaAssetId?: unknown } | undefined)?.mediaAssetId === 'string'
        ? (presRes.raw as { mediaAssetId: string }).mediaAssetId
        : undefined;
      const vaultRes = existingAssetId ? { ok: true as const, mediaAssetId: existingAssetId } : await registerInVault(outPath, 'pptx', title);
      cleanupCloudTemp();
      if (!vaultRes.ok && isCloud) {
        return { ok: false, error: `Nie udało się zapisać prezentacji w Media Vault: ${vaultRes.error}`, ...baseMeta };
      }
      return {
        ok: bytes > 0, path: outPath, bytes,
        mediaAssetId: vaultRes.ok ? vaultRes.mediaAssetId : undefined, engine: 'presentation_create', ...baseMeta,
      };
    }

    // PDF (Playwright), DOCX, XLSX via scripts/document_engine.py
    const scriptPath = path.resolve(process.cwd(), 'scripts', 'document_engine.py');
    const tmpSpec = path.join(os.tmpdir(), `nexus-artifact-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.json`);
    try {
      const pySpec: Record<string, unknown> = {
        ...enriched,
        format,
        path: outPath,
        engine: format === 'pdf' ? 'playwright' : undefined,
        dashboard: format === 'xlsx' ? (enriched.xlsxScope !== 'compact') : undefined,
        allow_formulas: format === 'xlsx',
      };
      writeFileSync(tmpSpec, JSON.stringify(pySpec), 'utf8');
      const proc = await runProcessAsync(resolvePythonBin(), [scriptPath, 'create', '--spec', tmpSpec], {
        timeoutMs: 60_000,
        maxOutputBytes: 8 * 1024 * 1024,
        signal: opts.signal,
        extraEnv: { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
      if (!proc.ok) {
        const parsedErr = parsePythonJsonOutput<{ error?: string }>(proc.stdout);
        return { ok: false, error: parsedErr.ok && parsedErr.value?.error ? parsedErr.value.error : (proc.stderr || 'Artifact engine failed.'), ...baseMeta };
      }
      const parsed = parsePythonJsonOutput<{ ok?: boolean; error?: string; engine?: string; overflows?: ArtifactGenerateResult['overflows'] }>(proc.stdout);
      if (!parsed.ok || !parsed.value?.ok) {
        return { ok: false, error: parsed.ok ? String(parsed.value?.error ?? 'Engine error') : parsed.error, ...baseMeta };
      }
      const bytes = existsSync(outPath) ? statSync(outPath).size : 0;
      opts.onPhase?.('verifying', 'Sprawdzam wygenerowany plik…');
      let pageCount: number | undefined;
      let textLen: number | undefined;
      if (format === 'pdf' && bytes > 0) {
        const pdfCheck = await verifyGeneratedPdf(outPath);
        pageCount = pdfCheck.pageCount;
        textLen = pdfCheck.textLen;
        if (!pdfCheck.ok) {
          try { const { rmSync } = await import('node:fs'); rmSync(outPath, { force: true }); } catch { /* noop */ }
          return { ok: false, error: pdfCheck.error, pageCount, chars: textLen, ...baseMeta };
        }
      }
      const vaultRes = bytes > 0 ? await registerInVault(outPath, format, title) : null;
      if (vaultRes && !vaultRes.ok && isCloud) {
        return { ok: false, error: `Nie udało się zapisać artefaktu w Media Vault: ${vaultRes.error}`, ...baseMeta };
      }
      const mediaAssetId = vaultRes?.ok ? vaultRes.mediaAssetId : undefined;
      opts.onPhase?.('done', 'Plik zweryfikowany i zapisany.');
      return {
        ok: bytes > 0,
        path: outPath,
        bytes,
        pageCount,
        chars: textLen ?? contentCheck.chars,
        mediaAssetId,
        engine: parsed.value.engine ?? 'python',
        aiModel: opts.aiModel,
        sourcesCount: opts.sourcesCount,
        overflows: parsed.value.overflows,
        ...baseMeta,
      };
    } finally {
      try { rmSync(tmpSpec, { force: true }); } catch { /* noop */ }
      cleanupCloudTemp();
    }
  } catch (err) {
    cleanupCloudTemp();
    return { ok: false, error: err instanceof Error ? err.message : String(err), ...baseMeta };
  }
}
