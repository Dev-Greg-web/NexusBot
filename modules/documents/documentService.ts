import { resolvePythonBin } from '../../shared/utils/pythonBin.ts';
import { execFileSync } from 'node:child_process';
import { runProcessAsync } from '../../shared/runtime/asyncExec.ts';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { getRuntimeConfig } from '../../shared/config/runtimeMode.ts';
import { isCloudPostgresActive } from '../../shared/database/cloud/cloudDatabase.ts';
import { PgMediaVaultRepository } from '../../shared/database/cloud/pgMediaUsageRepos.ts';
import { getDatabase } from '../../shared/database/db/connection.ts';
import { createDefaultStorageAdapter, getMediaSubdir, sanitizeFilename } from '../media/vault/mediaStorageAdapter.ts';
import { MediaVaultRepository } from '../media/vault/mediaVaultRepo.ts';
import type { MediaKind } from '../media/vault/mediaVaultTypes.ts';
import os from 'node:os';
import path from 'node:path';
import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import { verifyDocxFile, verifyPdfFile } from '../tasks/taskVerifier.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { validateApprovedPath } from '../computer-use/localFileService.ts';
import { validateToolArgs } from '../computer-use/toolSchemaValidator.ts';
import { resolveArtifactLayout } from '../artifacts/artifactThemes.ts';
import { DOCUMENT_TOOLS, resolveDocumentTitle, validateDocumentContent } from './documentTools.ts';
import { parsePythonJsonOutput } from '../presentations/presentationEngineRunner.ts';

const SUPPORTED_EXT = new Set(['.docx', '.pdf', '.xlsx']);

export interface DocumentFormatsCapabilitySnapshot {
  pythonAvailable: boolean;
  docxAvailable: boolean;
  pdfAvailable: boolean;
  xlsxAvailable: boolean;
  detail: string;
}

let cachedFormats: { at: number; snap: DocumentFormatsCapabilitySnapshot } | null = null;

export function getDocumentFormatsCapabilitySnapshot(): DocumentFormatsCapabilitySnapshot {
  const now = Date.now();
  if (cachedFormats && now - cachedFormats.at < 30_000) return cachedFormats.snap;

  const scriptPath = path.resolve(process.cwd(), 'scripts', 'document_engine.py');
  let pythonAvailable = false;
  let pdfAvailable = false;
  let xlsxAvailable = false;
  if (existsSync(scriptPath)) {
    try {
      const out = execFileSync(
        resolvePythonBin(),
        ['-c', 'import json, importlib.util as u; print(json.dumps({"pdf": bool(u.find_spec("reportlab") and u.find_spec("pypdf")), "xlsx": bool(u.find_spec("openpyxl"))}))'],
        { encoding: 'utf8', timeout: 5000, windowsHide: true },
      ).trim();
      const parsedOut = parsePythonJsonOutput<{ pdf?: boolean; xlsx?: boolean }>(out);
      if (!parsedOut.ok) throw new Error(parsedOut.error);
      const parsed = parsedOut.value;
      pythonAvailable = true;
      pdfAvailable = Boolean(parsed.pdf);
      xlsxAvailable = Boolean(parsed.xlsx);
    } catch {
      pythonAvailable = false;
    }
  }
  const docxAvailable = pythonAvailable && existsSync(scriptPath);
  const formats = [
    'TXT', 'JSON', 'CSV', 'HTML', 'MD',
    ...(docxAvailable ? ['DOCX'] : []),
    ...(pdfAvailable ? ['PDF'] : []),
    ...(xlsxAvailable ? ['XLSX'] : []),
  ];
  const snap: DocumentFormatsCapabilitySnapshot = {
    pythonAvailable,
    docxAvailable,
    pdfAvailable,
    xlsxAvailable,
    detail: `Native document engine ready for: ${formats.join(', ')}.`,
  };
  cachedFormats = { at: now, snap };
  return snap;
}

export async function executeDocumentTool(
  toolName: string,
  args: Record<string, unknown>,
  opts: { approvedDirs: string[]; allowAllUserDirs?: boolean; signal?: AbortSignal },
): Promise<ComputerToolResult> {
  const started = Date.now();
  const base = { toolName, source: 'local_fs' as const };
  try {
    killSwitch.assertAuthorized();
    const schema = DOCUMENT_TOOLS.find((t) => t.name === toolName)?.inputSchema;
    if (schema) {
      const check = validateToolArgs(schema, args);
      if (!check.valid) {
        return { ...base, ok: false, status: 'error', text: '', error: `Invalid arguments: ${check.errors.join(' ')}`, verified: false, durationMs: Date.now() - started };
      }
    }

    const rawPath = String(args.path ?? '').trim();
    const resolved = validateApprovedPath(rawPath, opts.approvedDirs, { allowAllUserDirs: opts.allowAllUserDirs });
    const ext = path.extname(resolved).toLowerCase();
    if (!SUPPORTED_EXT.has(ext)) {
      return { ...base, ok: false, status: 'error', text: '', error: `Unsupported document extension "${ext}". Supported: .docx, .pdf, .xlsx.`, verified: false, durationMs: Date.now() - started };
    }

    const scriptPath = path.resolve(process.cwd(), 'scripts', 'document_engine.py');
    if (!existsSync(scriptPath)) {
      return { ...base, ok: false, status: 'error', text: '', error: 'Document engine script not found.', verified: false, durationMs: Date.now() - started };
    }

    if (toolName === 'doc_create' && existsSync(resolved) && args.overwrite !== true) {
      return { ...base, ok: false, status: 'blocked', text: '', error: `Refusing to overwrite existing file "${resolved}". Pass overwrite: true to replace it.`, verified: false, durationMs: Date.now() - started };
    }
    let contentWarnings: string[] = [];
    const resolvedTitle = toolName === 'doc_create' ? resolveDocumentTitle(args, resolved) : undefined;
    if (toolName === 'doc_create' || toolName === 'doc_edit') {
      const contentCheck = validateDocumentContent(args, { ext, toolName });
      if (!contentCheck.valid) {
        return { ...base, ok: false, status: 'error', text: '', error: contentCheck.errors.join(' '), verified: false, durationMs: Date.now() - started };
      }
      contentWarnings = contentCheck.warnings;
    }
    if ((toolName === 'doc_read' || toolName === 'doc_edit') && !existsSync(resolved)) {
      return { ...base, ok: false, status: 'error', text: '', error: `File does not exist: "${resolved}".`, verified: false, durationMs: Date.now() - started };
    }

    const action = toolName === 'doc_create' ? 'create' : toolName === 'doc_read' ? 'read' : 'edit';
    const tmpSpec = path.join(os.tmpdir(), `nexus-doc-spec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.json`);
    try {
      const pySpec: Record<string, unknown> = { ...args, ...(resolvedTitle ? { title: resolvedTitle } : {}), format: ext.slice(1), path: resolved };
      let resolvedThemeMeta: { themeId: string; heroVariant: string; sectionVariant: string; cardsVariant: string } | null = null;
      if (action === 'create' && ext === '.pdf') {
        const requestedTheme = typeof args.theme === 'string' && args.theme.trim() ? args.theme.trim() : 'auto';
        const topic = resolvedTitle ?? path.basename(resolved, ext);
        const layout = resolveArtifactLayout(topic, requestedTheme);
        resolvedThemeMeta = {
          themeId: layout.themeId,
          heroVariant: typeof args.heroVariant === 'string' ? args.heroVariant : layout.heroVariant,
          sectionVariant: typeof args.sectionVariant === 'string' ? args.sectionVariant : layout.sectionVariant,
          cardsVariant: typeof args.cardsVariant === 'string' ? args.cardsVariant : layout.cardsVariant,
        };
        pySpec.engine = 'playwright';
        pySpec.theme = layout.themeId;
        pySpec.heroVariant = resolvedThemeMeta.heroVariant;
        pySpec.sectionVariant = resolvedThemeMeta.sectionVariant;
        pySpec.cardsVariant = resolvedThemeMeta.cardsVariant;
      }
      writeFileSync(tmpSpec, JSON.stringify(pySpec), 'utf8');
      const proc = await runProcessAsync(resolvePythonBin(), [scriptPath, action, '--spec', tmpSpec], {
        timeoutMs: action === 'create' && ext === '.pdf' ? 60_000 : 30_000,
        maxOutputBytes: 12 * 1024 * 1024,
        signal: opts.signal,
        extraEnv: { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
      if (!proc.ok) {
        const errParsed = parsePythonJsonOutput<{ error?: string }>(proc.stdout);
        const errMsg = errParsed.ok && errParsed.value?.error ? errParsed.value.error : (proc.stderr || 'Document engine failed.');
        return { ...base, ok: false, status: 'error', text: proc.stdout, error: errMsg, verified: false, durationMs: Date.now() - started };
      }
      const stdout = proc.stdout;
      const parsedOut = parsePythonJsonOutput<Record<string, unknown>>(stdout);
      if (!parsedOut.ok) {
        return { ...base, ok: false, status: 'error', text: '', error: parsedOut.error, verified: false, durationMs: Date.now() - started };
      }
      const parsed = parsedOut.value;
      if (!parsed.ok) {
        return { ...base, ok: false, status: 'error', text: '', error: String(parsed.error ?? 'Document engine failed.'), raw: parsed, verified: false, durationMs: Date.now() - started };
      }
      if (resolvedThemeMeta) {
        parsed.themeId = resolvedThemeMeta.themeId;
        parsed.heroVariant = resolvedThemeMeta.heroVariant;
        parsed.sectionVariant = resolvedThemeMeta.sectionVariant;
        parsed.cardsVariant = resolvedThemeMeta.cardsVariant;
      }
      if ((action === 'create' || action === 'edit') && ext === '.docx') {
        const docxCheck = verifyDocxFile(resolved);
        if (!docxCheck.valid) {
          return { ...base, ok: false, status: 'error', text: '', error: `DOCX verification failed: ${docxCheck.reason}`, verified: false, durationMs: Date.now() - started };
        }
      }
      if ((action === 'create' || action === 'edit') && ext === '.pdf') {
        const pdfCheck = verifyPdfFile(resolved);
        if (!pdfCheck.valid) {
          return { ...base, ok: false, status: 'error', text: '', error: `PDF verification failed: ${pdfCheck.reason}`, verified: false, durationMs: Date.now() - started };
        }
        parsed.pageCount = pdfCheck.pageCount;
        parsed.textLength = pdfCheck.textLength;
        parsed.verificationDetail = pdfCheck.reason;
      }
      if (action === 'create') {
        try {
          const storage = createDefaultStorageAdapter();
          const mimeMap: Record<string, string> = {
            '.pdf': 'application/pdf',
            '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          };
          const kind: MediaKind = 'document';
          const safeName = sanitizeFilename(path.basename(resolved));
          const relPath = path.posix.join(getMediaSubdir(kind), `${Date.now()}_${safeName}`);
          const bytes = readFileSync(resolved);
          await storage.put(relPath, bytes, mimeMap[ext] ?? 'application/octet-stream');
          const assetInput = {
            kind,
            filename: safeName,
            mimeType: mimeMap[ext] ?? 'application/octet-stream',
            sizeBytes: bytes.byteLength,
            relativePath: relPath,
            storageProvider: storage.provider,
            prompt: resolvedTitle ?? (typeof args.title === 'string' ? args.title : undefined),
          };
          const asset = isCloudPostgresActive()
            ? await new PgMediaVaultRepository().create(assetInput)
            : new MediaVaultRepository(getDatabase()).create(assetInput);
          parsed.mediaAssetId = asset.id;
          if (getRuntimeConfig().isCloud && resolved.startsWith(os.tmpdir())) {
            try { rmSync(resolved, { force: true }); } catch { /* ignore */ }
          }
        } catch (vaultErr) {
          if (getRuntimeConfig().isCloud) {
            if (resolved.startsWith(os.tmpdir())) {
              try { rmSync(resolved, { force: true }); } catch { /* ignore */ }
            }
            const errMsg = vaultErr instanceof Error ? vaultErr.message : String(vaultErr);
            return {
              ...base,
              ok: false,
              status: 'error',
              text: '',
              error: `Cloud Media Vault upload failed: ${errMsg}`,
              verified: false,
              durationMs: Date.now() - started,
            };
          }
          // Do not fail local doc_create if Media Vault is unavailable (e.g. uninitialized DB in standalone tests)
        }
      }
      const engineWarnings = Array.isArray(parsed.warnings) ? (parsed.warnings as string[]) : [];
      const hasShallowSections = contentWarnings.length > 0;
      const allWarnings = [...engineWarnings, ...contentWarnings];
      if (allWarnings.length > 0) {
        parsed.warnings = allWarnings;
      }
      if (hasShallowSections) {
        parsed.qualityStatus = 'PARTIALLY_COMPLETED';
        parsed.reason = 'Document contains shallow section(s) (< 2 sentences). Expand sections before marking FULLY_VERIFIED.';
      }
      return {
        ...base,
        ok: true,
        status: hasShallowSections ? 'executed' : 'verified',
        text: JSON.stringify(parsed, null, 2),
        raw: parsed,
        verified: !hasShallowSections,
        durationMs: Date.now() - started,
      };
    } finally {
      try { rmSync(tmpSpec, { force: true }); } catch { /* ignore */ }
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const stdoutErr = typeof (err as { stdout?: string })?.stdout === 'string' ? (err as { stdout: string }).stdout.trim() : '';
    let msg = rawMsg;
    if (stdoutErr) {
      try {
        const parsed = JSON.parse(stdoutErr) as { error?: string };
        if (parsed.error) msg = parsed.error;
      } catch { /* keep rawMsg */ }
    }
    return {
      ...base,
      ok: false,
      status: /Emergency Stop/i.test(msg) ? 'blocked' : 'error',
      text: '',
      error: msg,
      verified: false,
      durationMs: Date.now() - started,
    };
  }
}
