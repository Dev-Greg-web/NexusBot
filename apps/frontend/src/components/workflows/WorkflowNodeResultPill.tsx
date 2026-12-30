import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Eye, FileText, Loader2, Maximize2, Pin, Play } from 'lucide-react';
import { pinArtifactToChat } from '../../hooks/usePinnedArtifacts.ts';
import type { CanvasNode } from './workflowTypes.ts';

interface WorkflowNodeResultPillProps {
  node: CanvasNode;
  inspectMode?: boolean;
  onOpenFocus: () => void;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;
const FILE_EXT_RE = /\.(pdf|docx|xlsx|pptx|mp4|mp3|wav|zip)$/i;

interface LearningLink {
  kind: 'quiz' | 'flashcards';
  id: string;
  label: string;
}

interface MediaLink {
  assetId?: string;
  path?: string;
}

function extractLearningLink(output: unknown): LearningLink | null {
  if (!output || typeof output !== 'object') return null;
  const obj = output as Record<string, unknown>;
  if ((obj.kind === 'quiz' || obj.kind === 'flashcards') && typeof obj.id === 'string' && obj.id.trim()) {
    const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : obj.kind === 'quiz' ? 'Quiz' : 'Fiszki';
    return { kind: obj.kind, id: obj.id, label: title };
  }
  return null;
}

function extractMediaLink(output: unknown): MediaLink | null {
  if (typeof output === 'string' && (FILE_EXT_RE.test(output.trim()) || IMAGE_EXT_RE.test(output.trim()))) {
    return { path: output.trim() };
  }
  if (!output || typeof output !== 'object') return null;
  const obj = output as Record<string, unknown>;
  const assetId = typeof obj.assetId === 'string' && obj.assetId.trim() ? obj.assetId : undefined;
  const filePath = typeof obj.path === 'string' && obj.path.trim() ? obj.path : undefined;
  if (assetId || filePath) return { assetId, path: filePath };
  return null;
}

function summarizeOutput(output: unknown): { kind: 'image' | 'file' | 'text'; value: string; ext?: string } | null {
  if (output === null || output === undefined) return null;
  if (typeof output === 'string') {
    const trimmed = output.trim();
    if (!trimmed) return null;
    if (IMAGE_EXT_RE.test(trimmed)) return { kind: 'image', value: trimmed };
    if (FILE_EXT_RE.test(trimmed)) {
      const m = trimmed.match(FILE_EXT_RE);
      return { kind: 'file', value: trimmed.split(/[\\/]/).pop() ?? trimmed, ext: m?.[1]?.toUpperCase() };
    }
    return { kind: 'text', value: trimmed.slice(0, 220) };
  }
  if (typeof output === 'object') {
    const obj = output as Record<string, unknown>;
    if (typeof obj.path === 'string') {
      if (IMAGE_EXT_RE.test(obj.path)) return { kind: 'image', value: obj.path };
      const name = obj.path.split(/[\\/]/).pop() ?? obj.path;
      const ext = typeof obj.format === 'string' ? obj.format.toUpperCase() : name.match(FILE_EXT_RE)?.[1]?.toUpperCase();
      return { kind: 'file', value: name, ext };
    }
    if (typeof obj.summary === 'string' && obj.summary.trim()) return { kind: 'text', value: obj.summary.trim().slice(0, 220) };
    if (typeof obj.text === 'string' && obj.text.trim()) return { kind: 'text', value: obj.text.trim().slice(0, 220) };
    if (typeof obj.title === 'string' && obj.title.trim()) {
      const count = obj.count !== undefined ? ` (${String(obj.count)})` : '';
      return { kind: 'text', value: `${obj.title.trim()}${count}` };
    }
    if (typeof obj.message === 'string' && obj.message.trim()) return { kind: 'text', value: obj.message.trim().slice(0, 220) };
    const formatVal = (v: unknown): string => {
      if (typeof v === 'string') return v;
      if (typeof v === 'number' || typeof v === 'boolean') return String(v);
      try { return JSON.stringify(v); } catch { return ''; }
    };
    const cleanEntries = Object.entries(obj).filter(([k, v]) => !['memoryTag', 'triggeredAt', 't1'].includes(k) && v !== null && v !== undefined);
    if (cleanEntries.length > 0) {
      return { kind: 'text', value: cleanEntries.slice(0, 3).map(([k, v]) => `${k}: ${formatVal(v).slice(0, 80)}`).join(' · ') };
    }
  }
  return null;
}

export const WorkflowNodeResultPill: React.FC<WorkflowNodeResultPillProps> = ({
  node, inspectMode = false, onOpenFocus,
}) => {
  const [expanded, setExpanded] = useState(false);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  if (node.runState === 'running') {
    return (
      <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] font-medium text-amber-200">
        <Loader2 className="h-3 w-3 animate-spin" />
        <span>Wykonywanie...</span>
      </div>
    );
  }

  if (node.runState === 'failed' || node.lastError) {
    return (
      <div className="mt-2 rounded-lg border border-rose-500/35 bg-rose-950/35 text-[10px] text-rose-200" data-no-drag="true" onClick={stop}>
        <button type="button" onClick={() => setExpanded((v) => !v)} className="flex w-full items-center gap-1.5 px-2 py-1 text-left cursor-pointer">
          <AlertCircle className="h-3 w-3 shrink-0 text-rose-400" />
          <span className="min-w-0 flex-1 truncate">{node.lastError || 'Błąd kroku'}</span>
          {expanded ? <ChevronDown className="h-3 w-3 shrink-0" /> : <ChevronRight className="h-3 w-3 shrink-0" />}
        </button>
        {expanded && node.lastError && (
          <p className="border-t border-rose-500/20 px-2 py-1.5 text-[9.5px] leading-relaxed text-rose-200/90 break-words">
            {node.lastError}
          </p>
        )}
      </div>
    );
  }

  if (node.runState !== 'completed') return null;

  const summary = summarizeOutput(node.lastOutput);
  const learningLink = extractLearningLink(node.lastOutput);
  const mediaLink = extractMediaLink(node.lastOutput);
  const open = expanded || inspectMode;

  return (
    <div className="mt-2 rounded-lg border border-emerald-500/25 bg-emerald-950/25 text-[10px] text-emerald-200" data-no-drag="true" onClick={stop}>
      <div className="flex items-center gap-1 px-2 py-1">
        <button type="button" onClick={() => setExpanded((v) => !v)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer">
          <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
          <span className="font-mono text-emerald-300">{node.lastDurationMs ?? 0}ms</span>
          <span className="truncate text-emerald-200/85">· Zobacz wynik</span>
          {open ? <ChevronDown className="h-3 w-3 shrink-0 opacity-75" /> : <ChevronRight className="h-3 w-3 shrink-0 opacity-75" />}
        </button>
        <button
          type="button"
          title="Przypnij do czatu"
          onClick={() => pinArtifactToChat({ id: `wf-${node.id}`, title: node.label, kind: node.kind, previewText: summary?.value ?? node.label, source: 'workflow' })}
          className="rounded p-0.5 text-amber-300/80 hover:bg-white/10 hover:text-amber-200 cursor-pointer"
        >
          <Pin className="h-2.5 w-2.5" />
        </button>
        <button
          type="button"
          title="Otwórz w Focus Modalu"
          onClick={onOpenFocus}
          className="rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
        >
          <Maximize2 className="h-2.5 w-2.5" />
        </button>
      </div>

      {(learningLink || mediaLink) && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-emerald-500/15 px-2 py-1.5">
          {learningLink && (
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('nexus:open-learning', {
                    detail: { tab: learningLink.kind === 'flashcards' ? 'flashcards' : 'quizzes', id: learningLink.id },
                  }),
                )
              }
              className="inline-flex items-center gap-1 rounded-md bg-[#3B82F6] px-2 py-0.5 text-[10px] font-medium text-white hover:bg-blue-500 cursor-pointer"
            >
              <Play className="h-2.5 w-2.5 fill-current" />
              Otwórz w Nauce
            </button>
          )}
          {mediaLink && (
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('nexus:open-media', {
                    detail: { assetId: mediaLink.assetId, path: mediaLink.path },
                  }),
                )
              }
              className="inline-flex items-center gap-1 rounded-md border border-violet-400/35 bg-violet-500/20 px-2 py-0.5 text-[10px] font-medium text-violet-200 hover:bg-violet-500/30 cursor-pointer"
            >
              <Eye className="h-2.5 w-2.5" />
              Podgląd
            </button>
          )}
        </div>
      )}

      {open && summary && (
        <div className="border-t border-emerald-500/15 px-2 py-1.5 text-[10px] text-zinc-200">
          {summary.kind === 'image' ? (
            <img src={summary.value} alt={node.label} className="max-h-24 w-full rounded-md object-cover" />
          ) : summary.kind === 'file' ? (
            <div className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-violet-400/30 bg-violet-500/10 px-2 py-1 text-violet-200">
              <FileText className="h-3 w-3 shrink-0" />
              <span className="truncate">{summary.value}</span>
              {summary.ext && <span className="rounded bg-violet-500/25 px-1 text-[9px] font-semibold">{summary.ext}</span>}
            </div>
          ) : (
            <p className="line-clamp-3 leading-relaxed text-zinc-300">{summary.value}</p>
          )}
        </div>
      )}
    </div>
  );
};
