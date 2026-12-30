import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { ExpressionInput } from './ExpressionInput.tsx';
import { NodeSelect } from './NodeSelect.tsx';
import type { PreviewExpressionContext } from './expressionPreview.ts';
import { autoDetectInput } from './autoDetectInput.ts';
import { humanizeField, humanizeToolTitle } from './humanizeNodeLabels.ts';
import { useWorkflowMcpOptions } from './useWorkflowMcpOptions.ts';

interface JsonSchemaProp {
  type?: string;
  description?: string;
  enum?: Array<string | number>;
  default?: unknown;
}

interface McpSchemaFormProps {
  toolName?: string;
  inputSchema?: Record<string, unknown>;
  values: Record<string, unknown>;
  onChange: (nextValues: Record<string, unknown>) => void;
  exprCtx?: PreviewExpressionContext;
}

const NOTEBOOK_KEYS = new Set(['notebook_id', 'parent', 'notebook']);
const SOURCE_KEYS = new Set(['source_id', 'source_ids']);
const FILE_KEYS = new Set(['file_path', 'start_image', 'end_image']);
const DETECT_KEYS = new Set(['source', 'source_url', 'content']);

export const McpSchemaForm: React.FC<McpSchemaFormProps> = ({
  toolName,
  inputSchema,
  values,
  onChange,
  exprCtx,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const props = (inputSchema?.properties ?? {}) as Record<string, JsonSchemaProp>;
  const requiredSet = new Set<string>(
    Array.isArray(inputSchema?.required) ? (inputSchema!.required as string[]) : [],
  );
  const entries = Object.entries(props);

  const needsNotebooks = entries.some(([k]) => NOTEBOOK_KEYS.has(k));
  const needsSources = entries.some(([k]) => SOURCE_KEYS.has(k));
  const needsVaultFiles = entries.some(
    ([k]) => FILE_KEYS.has(k) || (k === 'content' && toolName === 'upload_source'),
  );
  const activeNotebookId = String(values.notebook_id ?? values.parent ?? values.notebook ?? '').trim();

  const { notebooks, sources, vaultFiles, loadingNotebooks, refreshNotebooks } = useWorkflowMcpOptions({
    needsNotebooks,
    needsSources,
    needsVaultFiles,
    notebookId: activeNotebookId || undefined,
  });

  if (entries.length === 0) {
    const info = humanizeToolTitle(toolName);
    return (
      <div className="flex items-center gap-2 rounded-xl bg-white/[0.035] px-3 py-2 text-[11.5px] text-zinc-300">
        <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
        <span className="leading-snug">{info.subtitle}.</span>
      </div>
    );
  }

  const ordered = [
    ...entries.filter(([k]) => requiredSet.has(k)),
    ...entries.filter(([k]) => !requiredSet.has(k)),
  ];

  const primaryEntries: Array<[string, JsonSchemaProp]> = [];
  const advancedEntries: Array<[string, JsonSchemaProp]> = [];
  for (const entry of ordered) {
    const info = humanizeField(entry[0], entry[1].description);
    if (info.advanced || primaryEntries.length >= 2) advancedEntries.push(entry);
    else primaryEntries.push(entry);
  }

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const updateField = (key: string, val: unknown) => {
    const next: Record<string, unknown> = { ...values, [key]: val };
    if (DETECT_KEYS.has(key) && typeof val === 'string') {
      const det = autoDetectInput(val);
      if (det) {
        if ('source_type' in props) next.source_type = det.sourceType;
        if (det.mimeType) {
          if ('mimeType' in props) next.mimeType = det.mimeType;
          if ('mime_type' in props) next.mime_type = det.mimeType;
        }
      }
    }
    onChange(next);
  };

  const renderField = ([key, schema]: [string, JsonSchemaProp]) => {
    const isReq = requiredSet.has(key);
    const info = humanizeField(key, schema.description);
    const val = values[key] ?? schema.default ?? '';
    const strVal = typeof val === 'string' ? val : val ? JSON.stringify(val) : '';
    const isFilePick = FILE_KEYS.has(key) || (key === 'content' && toolName === 'upload_source');
    const detected = DETECT_KEYS.has(key) ? autoDetectInput(strVal) : null;
    const isMultiline = key.includes('prompt') || key.includes('query') || key.includes('code') || key.includes('instruction');

    return (
      <div key={key} className="flex flex-col gap-1 text-[11px]" onMouseDown={stop} onPointerDown={stop} onClick={stop}>
        <div className="flex items-center justify-between gap-1">
          <span className="flex items-center gap-1 font-medium text-zinc-300">
            <span className="truncate">{info.label}</span>
            {isReq && <span className="text-rose-400">*</span>}
          </span>
          {NOTEBOOK_KEYS.has(key) && (
            <button type="button" onClick={refreshNotebooks} title="Odśwież listę notatników" className="rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer">
              <RefreshCw className={`h-3 w-3 ${loadingNotebooks ? 'animate-spin' : ''}`} />
            </button>
          )}
          {detected && (
            <span className="rounded-md bg-blue-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-blue-300">
              Wykryto: {detected.badge}
            </span>
          )}
        </div>

        {NOTEBOOK_KEYS.has(key) ? (
          <div className="flex flex-col gap-1.5">
            <NodeSelect
              value={strVal}
              onChange={(v) => updateField(key, v)}
              placeholder={loadingNotebooks ? 'Ładowanie notatników...' : 'Wybierz notatnik...'}
              options={[
                ...notebooks.map((nb) => ({ value: nb.id, label: `📘 ${nb.title}`, subtitle: nb.subtitle })),
                { value: '{{ $json }}', label: 'Użyj z poprzedniego kroku ({{ $json }})' },
              ]}
            />
            {notebooks.length === 0 && !loadingNotebooks && (
              <ExpressionInput value={strVal} onChange={(v) => updateField(key, v)} placeholder={info.placeholder} exprCtx={exprCtx ?? {}} />
            )}
          </div>
        ) : SOURCE_KEYS.has(key) && sources.length > 0 ? (
          <NodeSelect
            value={strVal}
            onChange={(v) => updateField(key, v)}
            placeholder="Wybierz źródło z notatnika..."
            options={[
              ...sources.map((s) => ({ value: s.id, label: s.title, badge: s.type })),
              { value: '{{ $json }}', label: 'Użyj z poprzedniego kroku ({{ $json }})' },
            ]}
          />
        ) : isFilePick ? (
          <div className="flex flex-col gap-1.5">
            {vaultFiles.length > 0 && (
              <NodeSelect
                value={vaultFiles.some((f) => f.path === strVal) ? strVal : ''}
                placeholder="Wybierz plik z Media Vault..."
                onChange={(pickedPath) => {
                  const picked = vaultFiles.find((f) => f.path === pickedPath);
                  if (!picked) return;
                  const next: Record<string, unknown> = { ...values, [key]: picked.path };
                  if ('mimeType' in props) next.mimeType = picked.mimeType;
                  if ('mime_type' in props) next.mime_type = picked.mimeType;
                  onChange(next);
                }}
                options={vaultFiles.map((f) => ({ value: f.path, label: `📎 ${f.filename}`, badge: f.kind }))}
              />
            )}
            <ExpressionInput value={strVal} onChange={(v) => updateField(key, v)} placeholder={info.placeholder} exprCtx={exprCtx ?? {}} />
          </div>
        ) : info.presetOptions ? (
          <NodeSelect value={String(val)} onChange={(v) => updateField(key, v)} options={info.presetOptions} />
        ) : Array.isArray(schema.enum) && schema.enum.length > 0 ? (
          <NodeSelect
            value={String(val)}
            onChange={(v) => updateField(key, schema.type === 'number' ? Number(v) : v)}
            options={schema.enum.map((opt) => ({ value: String(opt), label: String(opt) }))}
          />
        ) : schema.type === 'boolean' ? (
          <label className="flex items-center gap-2 py-0.5 cursor-pointer">
            <input type="checkbox" checked={Boolean(val)} onChange={(e) => updateField(key, e.target.checked)} className="h-3.5 w-3.5 rounded accent-blue-500" />
            <span className="text-[11px] text-zinc-400">{info.label}</span>
          </label>
        ) : schema.type === 'number' ? (
          <input
            type="number"
            value={val === '' ? '' : Number(val)}
            onChange={(e) => updateField(key, e.target.value === '' ? undefined : Number(e.target.value))}
            placeholder={info.placeholder}
            className="w-full rounded-xl bg-white/[0.045] px-3 py-2 text-[11.5px] text-zinc-100 outline-none focus:ring-1 focus:ring-blue-500/60"
          />
        ) : (
          <ExpressionInput
            value={strVal}
            onChange={(v) => updateField(key, v)}
            placeholder={info.placeholder}
            multiline={isMultiline}
            rows={isMultiline ? 2 : undefined}
            exprCtx={exprCtx ?? {}}
          />
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-2.5" onMouseDown={stop} onPointerDown={stop} onClick={stop} onWheel={stop}>
      {primaryEntries.map(renderField)}
      {advancedEntries.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-white/[0.06] pt-2">
          <button type="button" onClick={() => setShowAdvanced((s) => !s)} className="text-left text-[11px] font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer">
            {showAdvanced ? 'Ukryj ustawienia zaawansowane ▴' : `Ustawienia zaawansowane (${advancedEntries.length}) ▾`}
          </button>
          {showAdvanced && <div className="flex flex-col gap-2.5">{advancedEntries.map(renderField)}</div>}
        </div>
      )}
    </div>
  );
};
