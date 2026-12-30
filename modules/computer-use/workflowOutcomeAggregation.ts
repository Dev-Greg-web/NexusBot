import path from 'node:path';
import type { ComputerToolResult } from '../../shared/contracts/computerUseTypes.ts';
import type { PresentationVerificationReport } from '../presentations/presentationRequirements.ts';

export type ComputerUseLoopOutcome =
  | 'COMPLETED'
  | 'PARTIALLY_COMPLETED'
  | 'FAILED'
  | 'CANCELLED'
  | 'STOPPED';

export type ToolStageRole = 'artifact_create' | 'artifact_verify' | 'visual_preview' | 'auxiliary';

export interface ToolExecutionHistoryEntry {
  toolName: string;
  role: ToolStageRole;
  status: 'executed' | 'verified' | 'failed';
  ok: boolean;
  verified: boolean;
  artifactPath?: string;
  summary?: string;
  error?: string;
  timestamp: number;
}

export interface VerifiedArtifactRecord {
  path: string;
  createdBy: string;
  verifiedBy: string;
  verifiedAt: number;
  verificationStatus: 'passed';
}

export interface WorkflowStageAggregation {
  outcome: ComputerUseLoopOutcome;
  verified: boolean;
  artifactVerified: boolean;
  verifiedArtifacts: VerifiedArtifactRecord[];
  succeededStages: ToolExecutionHistoryEntry[];
  failedStages: ToolExecutionHistoryEntry[];
  incompleteReasons: string[];
  workflowError?: string;
  summaryNote?: string;
}

const ARTIFACT_CREATE_TOOLS = new Set([
  'presentation_create',
  'doc_create',
  'doc_edit',
  'fs_write_file',
  'fs_copy',
  'fs_move',
  'davinci_render_export',
]);

const ARTIFACT_VERIFY_TOOLS = new Set([
  'presentation_inspect',
  'notebooklm_verify_output',
  'gemini_verify_report',
  'video_verify_render',
]);

export function classifyToolStageRole(toolName: string): ToolStageRole {
  if (ARTIFACT_CREATE_TOOLS.has(toolName)) return 'artifact_create';
  if (ARTIFACT_VERIFY_TOOLS.has(toolName) || /(_inspect|_verify)$/i.test(toolName)) return 'artifact_verify';
  if (toolName === 'presentation_render_previews' || /_render_previews$/i.test(toolName)) return 'visual_preview';
  return 'auxiliary';
}

export function extractToolArtifactPath(callArgs: Record<string, unknown>, raw?: unknown): string | undefined {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const candidate =
    typeof obj.outputPath === 'string' && obj.outputPath.trim() ? obj.outputPath
      : typeof obj.path === 'string' && obj.path.trim() ? obj.path
        : typeof callArgs.outputPath === 'string' && callArgs.outputPath.trim() ? callArgs.outputPath
          : typeof callArgs.filePath === 'string' && callArgs.filePath.trim() ? callArgs.filePath
            : typeof callArgs.path === 'string' && callArgs.path.trim() ? callArgs.path
              : undefined;
  return candidate ? path.resolve(candidate.trim()) : undefined;
}

function normalizeArtifactKey(filePath: string): string {
  return path.resolve(filePath).toLowerCase();
}

export interface WorkflowExecutionHistory {
  recordToolResult(input: {
    toolName: string;
    callArgs: Record<string, unknown>;
    res: ComputerToolResult;
    summary?: string;
  }): ToolExecutionHistoryEntry;
  recordWorkflowError(reason: string): void;
  getSnapshot(): {
    entries: ToolExecutionHistoryEntry[];
    verifiedArtifacts: VerifiedArtifactRecord[];
    workflowErrors: string[];
  };
}

export function createWorkflowExecutionHistory(): WorkflowExecutionHistory {
  const entries: ToolExecutionHistoryEntry[] = [];
  const createdArtifacts = new Map<string, { path: string; createdBy: string }>();
  const verifiedArtifacts = new Map<string, VerifiedArtifactRecord>();
  const workflowErrors: string[] = [];

  return {
    recordToolResult({ toolName, callArgs, res, summary }) {
      const role = classifyToolStageRole(toolName);
      const artifactPath = extractToolArtifactPath(callArgs, res.raw);
      const timestamp = Date.now();
      const entry: ToolExecutionHistoryEntry = {
        toolName,
        role,
        status: !res.ok ? 'failed' : res.verified ? 'verified' : 'executed',
        ok: Boolean(res.ok),
        verified: Boolean(res.ok && res.verified),
        artifactPath,
        summary,
        error: res.ok ? undefined : res.error ?? `${toolName} failed.`,
        timestamp,
      };
      entries.push(entry);

      if (role === 'artifact_create' && res.ok && artifactPath) {
        createdArtifacts.set(normalizeArtifactKey(artifactPath), { path: artifactPath, createdBy: toolName });
      } else if (role === 'artifact_verify' && artifactPath) {
        const key = normalizeArtifactKey(artifactPath);
        if (res.ok && res.verified) {
          const created = createdArtifacts.get(key);
          verifiedArtifacts.set(key, {
            path: created?.path ?? artifactPath,
            createdBy: created?.createdBy ?? 'unknown',
            verifiedBy: toolName,
            verifiedAt: timestamp,
            verificationStatus: 'passed',
          });
        } else if (!res.ok) {
          verifiedArtifacts.delete(key);
        }
      }
      return entry;
    },
    recordWorkflowError(reason: string) {
      const trimmed = reason.trim();
      if (trimmed) workflowErrors.push(trimmed);
    },
    getSnapshot() {
      return {
        entries: [...entries],
        verifiedArtifacts: [...verifiedArtifacts.values()],
        workflowErrors: [...workflowErrors],
      };
    },
  };
}

export function formatPartialCompletionNote(
  agg: Omit<WorkflowStageAggregation, 'summaryNote'>,
  presentationReport?: PresentationVerificationReport | null,
): string {
  const succeededLabels = Array.from(new Set(agg.succeededStages.map((s) => `${s.toolName} [${s.status.toUpperCase()}]`)));
  const artifacts = agg.verifiedArtifacts.map((a) => `${a.path} (zweryfikowany przez ${a.verifiedBy})`);
  const failedLabels = agg.failedStages.map((s) => `${s.toolName}: ${s.error ?? 'niepowodzenie'}`);
  const lines = [
    'Status zadania: **PARTIALLY_COMPLETED** (nie oznaczono jako `VERIFIED`, ponieważ nie wszystkie wymagane lub końcowe etapy zostały ukończone).',
  ];
  if (succeededLabels.length > 0) lines.push(`- Etapy zakończone sukcesem: ${succeededLabels.join(', ')}.`);
  if (artifacts.length > 0) lines.push(`- Zweryfikowane artefakty: ${artifacts.join('; ')}.`);
  if (presentationReport) {
    lines.push(`- Inspekcja strukturalna: ${presentationReport.ooxmlValid ? 'OK' : 'FAILED'}, slajdy: ${presentationReport.actualSlideCount}, Visual QA: ${presentationReport.visualQaStatus}.`);
  }
  if (failedLabels.length > 0) lines.push(`- Etapy z błędem: ${failedLabels.join('; ')}.`);
  if (agg.workflowError) lines.push(`- Błąd nadrzędnego workflow / Computer Use: ${agg.workflowError}`);
  if (agg.incompleteReasons.length > 0) lines.push(`- Niespełnione / nieukończone wymagania: ${agg.incompleteReasons.join(' ')}`);
  return lines.join('\n');
}

export function aggregateComputerUseOutcome(input: {
  rawOutcome: 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'STOPPED';
  failureReason?: string;
  history: WorkflowExecutionHistory;
  presentationReport?: PresentationVerificationReport | null;
  aborted?: boolean;
  emergencyStopped?: boolean;
  delegationPartialFailure?: boolean;
  delegationNote?: string;
}): WorkflowStageAggregation {
  const snapshot = input.history.getSnapshot();
  const succeededStages = snapshot.entries.filter((e) => e.ok);
  const failedStages = snapshot.entries.filter((e) => !e.ok);
  const workflowError = input.failureReason?.trim() || snapshot.workflowErrors.at(-1) || undefined;
  const incompleteReasons = Array.from(new Set([
    ...(input.presentationReport?.unmetRequirements ?? []),
    ...failedStages.map((s) => `${s.toolName}: ${s.error ?? 'failed'}`),
    ...(workflowError ? [workflowError] : []),
    ...(input.delegationNote ? [input.delegationNote] : []),
  ]));

  const presentationValid = input.presentationReport
    ? Boolean(
      input.presentationReport.fileExists &&
      input.presentationReport.ooxmlValid &&
      input.presentationReport.contentQaPassed &&
      input.presentationReport.slideCountMatched,
    )
    : true;
  const structuralArtifactVerified = snapshot.verifiedArtifacts.length > 0 && presentationValid;

  if (input.emergencyStopped || input.rawOutcome === 'STOPPED') {
    return { outcome: 'STOPPED', verified: false, artifactVerified: structuralArtifactVerified, verifiedArtifacts: snapshot.verifiedArtifacts, succeededStages, failedStages, incompleteReasons, workflowError };
  }
  if (input.aborted || input.rawOutcome === 'CANCELLED') {
    return { outcome: 'CANCELLED', verified: false, artifactVerified: structuralArtifactVerified, verifiedArtifacts: snapshot.verifiedArtifacts, succeededStages, failedStages, incompleteReasons, workflowError };
  }

  let outcome: ComputerUseLoopOutcome = 'COMPLETED';
  let verified = false;
  if (input.rawOutcome === 'COMPLETED') {
    if (input.presentationReport) {
      if (input.presentationReport.overallStatus === 'COMPLETED') {
        outcome = 'COMPLETED';
        verified = input.presentationReport.fullyVerified;
      } else if (input.presentationReport.overallStatus === 'PARTIALLY_COMPLETED') {
        outcome = 'PARTIALLY_COMPLETED';
        verified = false;
      } else {
        outcome = 'FAILED';
        verified = false;
      }
    } else if (failedStages.length > 0 && structuralArtifactVerified) {
      outcome = 'PARTIALLY_COMPLETED';
      verified = false;
    } else if (failedStages.length > 0) {
      const recovered = failedStages.every((f) => {
        const fIdx = snapshot.entries.indexOf(f);
        return snapshot.entries.some((s, sIdx) => {
          if (!s.ok || sIdx <= fIdx) return false;
          if (s.toolName === f.toolName) return true;
          // If waiting for a guessed window title timed out, a later successful focus
          // recovers the workflow without forgiving any failed mutating action.
          if (f.toolName === 'computer_wait_window' && s.toolName === 'computer_focus') return true;
          return false;
        });
      });
      outcome = recovered ? 'COMPLETED' : 'FAILED';
      verified = recovered;
    } else {
      outcome = 'COMPLETED';
      verified = true;
    }
  } else if (structuralArtifactVerified) {
    outcome = 'PARTIALLY_COMPLETED';
    verified = false;
  } else {
    outcome = 'FAILED';
    verified = false;
  }

  if (outcome === 'COMPLETED' && input.delegationPartialFailure) {
    outcome = 'PARTIALLY_COMPLETED';
    verified = false;
  }

  const base: Omit<WorkflowStageAggregation, 'summaryNote'> = {
    outcome,
    verified,
    artifactVerified: structuralArtifactVerified,
    verifiedArtifacts: snapshot.verifiedArtifacts,
    succeededStages,
    failedStages,
    incompleteReasons,
    workflowError,
  };
  return outcome === 'PARTIALLY_COMPLETED'
    ? { ...base, summaryNote: formatPartialCompletionNote(base, input.presentationReport) }
    : base;
}
