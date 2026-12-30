import { resolvePythonBin } from '../../shared/utils/pythonBin.ts';
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { TaskOutcomeState, VerificationEvidence } from './taskVerifier.ts';

export type VerificationOutcome =
  | 'SUCCESS'
  | 'PARTIAL_SUCCESS'
  | 'FAILED'
  | 'BLOCKED'
  | 'UNKNOWN'
  | 'CANCELLED';

export function mapVerificationOutcome(
  outcomeState: TaskOutcomeState,
  opts?: { blocked?: boolean; cancelled?: boolean; unknown?: boolean },
): VerificationOutcome {
  if (opts?.cancelled) return 'CANCELLED';
  if (opts?.blocked) return 'BLOCKED';
  if (opts?.unknown) return 'UNKNOWN';
  if (outcomeState === 'COMPLETED') return 'SUCCESS';
  if (outcomeState === 'PARTIALLY_COMPLETED') return 'PARTIAL_SUCCESS';
  return 'FAILED';
}

export function verifyPdfFile(
  filePath: string,
): { valid: boolean; pageCount: number; textLength: number; reason: string } {
  if (!existsSync(filePath)) {
    return { valid: false, pageCount: 0, textLength: 0, reason: 'PDF file does not exist on disk.' };
  }
  const st = statSync(filePath);
  if (!st.isFile() || st.size < 5) {
    return { valid: false, pageCount: 0, textLength: 0, reason: `Invalid PDF file size (${st.size} bytes).` };
  }
  const fd = openSync(filePath, 'r');
  const header = Buffer.alloc(5);
  try {
    readSync(fd, header, 0, 5, 0);
  } finally {
    closeSync(fd);
  }
  if (header.toString('ascii') !== '%PDF-') {
    return {
      valid: false,
      pageCount: 0,
      textLength: 0,
      reason: 'File does not start with a valid %PDF- header.',
    };
  }
  try {
    const raw = execFileSync(
      resolvePythonBin(),
      [
        '-c',
        "import json, sys; from pypdf import PdfReader; r=PdfReader(sys.argv[1]); pages=[(p.extract_text() or '').strip() for p in r.pages]; print(json.dumps({'pageCount': len(pages), 'textLength': sum(len(p) for p in pages)}))",
        filePath,
      ],
      {
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
        encoding: 'utf8',
        timeout: 20_000,
        windowsHide: true,
      },
    ).trim();
    const parsed = JSON.parse(raw) as { pageCount?: number; textLength?: number };
    const pageCount = Math.max(0, Number(parsed.pageCount) || 0);
    const textLength = Math.max(0, Number(parsed.textLength) || 0);
    if (pageCount < 1) {
      return { valid: false, pageCount, textLength, reason: 'PDF contains 0 pages.' };
    }
    return {
      valid: true,
      pageCount,
      textLength,
      reason: `Valid PDF (%PDF- header, ${pageCount} page(s), ${st.size} bytes, ${textLength} text chars).`,
    };
  } catch (err) {
    return {
      valid: false,
      pageCount: 0,
      textLength: 0,
      reason: `Failed to inspect PDF contents (pypdf): ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function verifyXlsxFile(filePath: string): { valid: boolean; sheetCount: number; reason: string } {
  if (!existsSync(filePath)) {
    return { valid: false, sheetCount: 0, reason: 'XLSX file does not exist on disk.' };
  }
  const st = statSync(filePath);
  if (!st.isFile() || st.size < 4) {
    return { valid: false, sheetCount: 0, reason: `Invalid XLSX file size (${st.size} bytes).` };
  }
  const fd = openSync(filePath, 'r');
  const header = Buffer.alloc(4);
  try {
    readSync(fd, header, 0, 4, 0);
  } finally {
    closeSync(fd);
  }
  if (!(header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x03 && header[3] === 0x04)) {
    return {
      valid: false,
      sheetCount: 0,
      reason: 'File does not have a valid XLSX/ZIP header (PK\\x03\\x04).',
    };
  }
  try {
    const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead($env:NEXUS_XLSX_PATH)
try {
  $wb = $zip.GetEntry('xl/workbook.xml')
  if (-not $wb) { Write-Error 'Missing xl/workbook.xml'; exit 2 }
  $sheets = @($zip.Entries | Where-Object { $_.FullName -match '^xl/worksheets/sheet\\d+\\.xml$' })
  Write-Output $sheets.Count
} finally { $zip.Dispose() }
`;
    const raw = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        env: { ...process.env, NEXUS_XLSX_PATH: filePath },
        encoding: 'utf8',
        timeout: 15_000,
        windowsHide: true,
      },
    ).trim();
    const sheetCount = Math.max(0, Number.parseInt(raw, 10) || 0);
    if (sheetCount === 0) {
      return { valid: false, sheetCount: 0, reason: 'XLSX archive contains no worksheets.' };
    }
    return {
      valid: true,
      sheetCount,
      reason: `Valid XLSX (${sheetCount} sheet(s), ${st.size} bytes).`,
    };
  } catch (err) {
    return {
      valid: false,
      sheetCount: 0,
      reason: `Failed to inspect XLSX contents: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function verifyExpectedDirs(expectedDirs: unknown): VerificationEvidence[] {
  if (!Array.isArray(expectedDirs)) return [];
  const evidence: VerificationEvidence[] = [];
  for (const raw of expectedDirs) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const dirPath = raw.trim();
    if (!existsSync(dirPath)) {
      evidence.push({
        kind: 'file',
        label: dirPath,
        passed: false,
        detail: 'Expected directory does not exist on disk.',
      });
      continue;
    }
    try {
      const st = statSync(dirPath);
      evidence.push({
        kind: 'file',
        label: dirPath,
        passed: st.isDirectory(),
        detail: st.isDirectory() ? 'Directory exists.' : 'Path exists but is not a directory.',
      });
    } catch (err) {
      evidence.push({
        kind: 'file',
        label: dirPath,
        passed: false,
        detail: `Failed to stat directory: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }
  return evidence;
}

export function evaluateComputerUseLogs(db: DatabaseSync, taskId: string): VerificationEvidence | null {
  try {
    const cuLogs = db
      .prepare(`SELECT rowid, tool_name, status, verified, error FROM computer_use_logs WHERE task_id = ? ORDER BY created_at ASC, rowid ASC`)
      .all(taskId) as Array<{ rowid: number; tool_name: string; status: string; verified: number; error: string | null }>;
    if (cuLogs.length === 0) return null;

    const unresolved: Array<{ tool_name: string; status: string }> = [];
    let repairedCount = 0;
    for (let i = 0; i < cuLogs.length; i++) {
      const log = cuLogs[i];
      if (log.status !== 'error' && log.status !== 'blocked' && log.status !== 'cancelled') continue;
      const isEmergencyStop = /emergency stop/i.test(log.error ?? '');
      const repairedLater =
        !isEmergencyStop &&
        cuLogs.slice(i + 1).some(
          (later) =>
            later.tool_name === log.tool_name &&
            (later.status === 'verified' || later.status === 'executed') &&
            !later.error,
        );
      if (repairedLater) repairedCount += 1;
      else unresolved.push({ tool_name: log.tool_name, status: log.status });
    }

    return {
      kind: 'computer_use',
      label: 'computer_use_logs',
      passed: unresolved.length === 0,
      detail:
        unresolved.length === 0
          ? repairedCount > 0
            ? `All ${cuLogs.length} Computer Use action(s) resolved (${repairedCount} earlier failure(s) repaired).`
            : `All ${cuLogs.length} Computer Use action(s) completed without error.`
          : `${unresolved.length}/${cuLogs.length} unresolved Computer Use action failure(s): ${unresolved.map((l) => `${l.tool_name}:${l.status}`).join(', ')}`,
    };
  } catch {
    return null;
  }
}


