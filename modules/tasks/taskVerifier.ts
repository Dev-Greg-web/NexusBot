import { extractZipEntryBuffer, readZipEntriesFromFile, stripXmlToText } from '../../shared/utils/zipReader.ts';
import { existsSync, openSync, readSync, closeSync, statSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { SqliteTaskRepository } from '../tasks/sqliteTaskRepo.ts';
import type { TaskRecord, TaskRunRecord } from './taskInterfaces.ts';
import { evaluateComputerUseLogs, mapVerificationOutcome, verifyExpectedDirs, verifyPdfFile, verifyXlsxFile, type VerificationOutcome } from './taskVerifierExtras.ts';
export { verifyPdfFile, verifyXlsxFile, mapVerificationOutcome, type VerificationOutcome };

export type TaskOutcomeState =
  | 'PENDING'
  | 'RUNNING'
  | 'PARTIALLY_COMPLETED'
  | 'VERIFYING'
  | 'COMPLETED'
  | 'FAILED';

export interface VerificationEvidence {
  kind: 'output' | 'file' | 'docx' | 'pdf' | 'pptx' | 'xlsx' | 'computer_use' | 'shell' | 'web_dev_server';
  label: string;
  passed: boolean;
  detail: string;
}

export interface VerificationResult {
  verified: boolean;
  outcomeState: TaskOutcomeState;
  verificationOutcome: VerificationOutcome;
  summary: string;
  evidence: VerificationEvidence[];
}

export function verifyDocxFile(
  filePath: string,
  expectedText?: string,
): { valid: boolean; extractedText: string; reason: string } {
  if (!existsSync(filePath)) {
    return { valid: false, extractedText: '', reason: 'DOCX file does not exist on disk.' };
  }
  const st = statSync(filePath);
  if (!st.isFile() || st.size < 4) {
    return { valid: false, extractedText: '', reason: `Invalid DOCX file size (${st.size} bytes).` };
  }
  // Check ZIP/OOXML magic header (PK\x03\x04) — rejects plain text renamed to .docx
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
      extractedText: '',
      reason: 'File does not have a valid DOCX/ZIP header (PK\\x03\\x04). It may be plain text renamed to .docx.',
    };
  }
  try {
    const { buf, entries } = readZipEntriesFromFile(filePath);
    const entry = entries.find((e) => e.name === 'word/document.xml');
    if (!entry) {
      return { valid: false, extractedText: '', reason: 'Failed to read DOCX contents: Missing word/document.xml' };
    }
    const xml = extractZipEntryBuffer(buf, entry).toString('utf8');
    const extracted = stripXmlToText(xml);
    if (expectedText && !extracted.includes(expectedText)) {
      return {
        valid: false,
        extractedText: extracted,
        reason: `DOCX is valid ZIP/OOXML, but extracted text does not contain "${expectedText}".`,
      };
    }
    return {
      valid: true,
      extractedText: extracted,
      reason: expectedText
        ? `Valid DOCX containing "${expectedText}" (${st.size} bytes).`
        : `Valid DOCX (${st.size} bytes, ${extracted.length} text chars).`,
    };
  } catch (err) {
    return {
      valid: false,
      extractedText: '',
      reason: `Failed to read DOCX contents: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function verifyPptxFile(
  filePath: string,
  expectedText?: string,
): { valid: boolean; slideCount: number; extractedText: string; reason: string } {
  if (!existsSync(filePath)) {
    return { valid: false, slideCount: 0, extractedText: '', reason: 'PPTX file does not exist on disk.' };
  }
  const st = statSync(filePath);
  if (!st.isFile() || st.size < 4) {
    return { valid: false, slideCount: 0, extractedText: '', reason: `Invalid PPTX file size (${st.size} bytes).` };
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
      slideCount: 0,
      extractedText: '',
      reason: 'File does not have a valid PPTX/ZIP header (PK\\x03\\x04). It may be plain text renamed to .pptx.',
    };
  }
  try {
    const { buf, entries } = readZipEntriesFromFile(filePath);
    const slides = entries
      .filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (slides.length === 0) {
      return { valid: false, slideCount: 0, extractedText: '', reason: 'Failed to read PPTX contents: Missing ppt/slides/slide*.xml' };
    }
    const extracted = slides
      .map((entry) => stripXmlToText(extractZipEntryBuffer(buf, entry).toString('utf8')))
      .join(' ')
      .trim();
    const slideCount = slides.length;
    if (expectedText && !extracted.includes(expectedText)) {
      return {
        valid: false,
        slideCount,
        extractedText: extracted,
        reason: `PPTX is valid ZIP/OOXML (${slideCount} slides), but extracted text does not contain "${expectedText}".`,
      };
    }
    return {
      valid: true,
      slideCount,
      extractedText: extracted,
      reason: expectedText
        ? `Valid PPTX (${slideCount} slides) containing "${expectedText}" (${st.size} bytes).`
        : `Valid PPTX (${slideCount} slides, ${st.size} bytes, ${extracted.length} text chars).`,
    };
  } catch (err) {
    return {
      valid: false,
      slideCount: 0,
      extractedText: '',
      reason: `Failed to read PPTX contents: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function verifyTaskResult(
  db: DatabaseSync,
  task: TaskRecord,
  run: TaskRunRecord,
  outputText: string,
): VerificationResult {
  const evidence: VerificationEvidence[] = [];
  const trimmed = outputText.trim();

  // 1. Output substance check
  if (trimmed.length === 0) {
    evidence.push({
      kind: 'output',
      label: 'non-empty output',
      passed: false,
      detail: 'Task produced empty output.',
    });
  } else if (/^\[(?:error|failed|aborted)\]/i.test(trimmed)) {
    evidence.push({
      kind: 'output',
      label: 'non-error output',
      passed: false,
      detail: `Output begins with error marker: ${trimmed.slice(0, 120)}`,
    });
  } else {
    evidence.push({
      kind: 'output',
      label: 'non-empty output',
      passed: true,
      detail: `Output length: ${trimmed.length} chars.`,
    });
  }

  // 2. Expected files check (if specified in task payload)
  const expectedFiles = Array.isArray(task.payload?.expectedFiles)
    ? (task.payload.expectedFiles as unknown[]).filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
    : [];
  const expectedText =
    typeof task.payload?.expectedText === 'string' && task.payload.expectedText.trim()
      ? task.payload.expectedText.trim()
      : undefined;
  for (const filePath of expectedFiles) {
    if (/\.docx$/i.test(filePath)) {
      const docxCheck = verifyDocxFile(filePath, expectedText);
      evidence.push({
        kind: 'docx',
        label: filePath,
        passed: docxCheck.valid,
        detail: docxCheck.reason,
      });
      continue;
    }
    if (/\.pptx$/i.test(filePath)) {
      const pptxCheck = verifyPptxFile(filePath, expectedText);
      evidence.push({
        kind: 'pptx',
        label: filePath,
        passed: pptxCheck.valid,
        detail: pptxCheck.reason,
      });
      continue;
    }
    if (/\.pdf$/i.test(filePath)) {
      const pdfCheck = verifyPdfFile(filePath);
      evidence.push({
        kind: 'pdf',
        label: filePath,
        passed: pdfCheck.valid,
        detail: pdfCheck.reason,
      });
      continue;
    }
    if (/\.xlsx$/i.test(filePath)) {
      const xlsxCheck = verifyXlsxFile(filePath);
      evidence.push({
        kind: 'xlsx',
        label: filePath,
        passed: xlsxCheck.valid,
        detail: xlsxCheck.reason,
      });
      continue;
    }
    if (existsSync(filePath)) {
      try {
        const st = statSync(filePath);
        evidence.push({
          kind: 'file',
          label: filePath,
          passed: st.isFile() && st.size > 0,
          detail: st.isFile() ? `File exists (${st.size} bytes).` : 'Path exists but is not a regular file.',
        });
      } catch (err) {
        evidence.push({
          kind: 'file',
          label: filePath,
          passed: false,
          detail: `Failed to stat file: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    } else {
      evidence.push({
        kind: 'file',
        label: filePath,
        passed: false,
        detail: 'Expected file does not exist on disk.',
      });
    }
  }

  // 2b. Expected directories check (if specified in task payload)
  evidence.push(...verifyExpectedDirs(task.payload?.expectedDirs));

  // 3. Computer Use action audit check (order-sensitive; repaired earlier errors pass)
  const cuEvidence = evaluateComputerUseLogs(db, task.id);
  if (cuEvidence) evidence.push(cuEvidence);

  const verified = evidence.length > 0 && evidence.every((e) => e.passed);
  const passedCount = evidence.filter((e) => e.passed).length;
  const outcomeState: TaskOutcomeState = verified
    ? 'COMPLETED'
    : passedCount > 0
      ? 'PARTIALLY_COMPLETED'
      : 'FAILED';
  const verificationOutcome = mapVerificationOutcome(outcomeState);
  const summary = verified
    ? `COMPLETED — Verified (${passedCount}/${evidence.length} checks passed).`
    : `${outcomeState} (${passedCount}/${evidence.length} checks passed): ${evidence.filter((e) => !e.passed).map((e) => e.detail).join('; ')}`;

  const taskRepo = new SqliteTaskRepository(db);
  try {
    taskRepo.addArtifact(
      run.id,
      'verification',
      verified ? 'verification-passed' : 'verification-failed',
      JSON.stringify({ verified, outcomeState, summary, evidence, checkedAt: new Date().toISOString() }, null, 2),
    );
  } catch {
    // Best-effort artifact recording
  }
  if (verified) taskRepo.markVerified(task.id);

  return { verified, outcomeState, verificationOutcome, summary, evidence };
}


