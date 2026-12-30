import type { WorkflowNode } from '../../shared/contracts/workflowTypes.ts';
import { killSwitch } from '../../shared/security/killSwitch.ts';
import { assertPublicHttpUrl } from '../browser/ssrfGuard.ts';
import {
  readSafePath,
  resolveWorkflowTemplate,
  type ExpressionContext,
} from './workflowExpressionResolver.ts';

export interface AutomationStepResult {
  ok: boolean;
  output: unknown;
  json?: unknown;
  status?: string;
  costEstimate?: number;
  error?: string;
}

export function evaluateComparison(actual: unknown, operator: string, expected: string): boolean {
  const str =
    actual === null || actual === undefined
      ? ''
      : typeof actual === 'object'
        ? JSON.stringify(actual)
        : String(actual);
  switch (operator) {
    case 'not_empty':
      return str.trim().length > 0;
    case 'equals':
      return str === expected;
    case 'contains':
      return str.includes(expected);
    case 'regex':
      try {
        return new RegExp(expected).test(str);
      } catch {
        return false;
      }
    case 'gt':
      return Number(actual) > Number(expected);
    case 'lt':
      return Number(actual) < Number(expected);
    default:
      return false;
  }
}

export function isAutomationNodeType(type: string): boolean {
  return (
    type === 'http_request' ||
    type === 'switch_router' ||
    type === 'loop_iterator' ||
    type === 'merge_aggregator' ||
    type === 'delay_wait' ||
    type === 'transform_set' ||
    type === 'filter_gate'
  );
}

export async function executeAutomationNode(
  node: WorkflowNode,
  inputs: Record<string, unknown>,
  exprCtx: ExpressionContext,
  signal?: AbortSignal,
): Promise<AutomationStepResult> {
  switch (node.data.type) {
    case 'http_request': {
      const cfg = node.data.config;
      const resolvedUrl = resolveWorkflowTemplate(cfg.url ?? '', exprCtx);
      try {
        await assertPublicHttpUrl(resolvedUrl);
      } catch (err) {
        return { ok: false, output: null, error: err instanceof Error ? err.message : String(err) };
      }
      const timeoutMs = Math.min(60_000, Math.max(1_000, cfg.timeoutMs ?? 15_000));
      let headers: Record<string, string> = {};
      if (cfg.headersJson?.trim()) {
        try {
          headers = JSON.parse(resolveWorkflowTemplate(cfg.headersJson, exprCtx)) as Record<string, string>;
        } catch {
          return { ok: false, output: null, error: 'Nieprawidłowy JSON w nagłówkach HTTP.' };
        }
      }
      const bodyStr =
        cfg.method !== 'GET' && cfg.bodyJson?.trim()
          ? resolveWorkflowTemplate(cfg.bodyJson, exprCtx)
          : undefined;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const onAbort = () => controller.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const res = await fetch(resolvedUrl, {
          method: cfg.method || 'GET',
          headers,
          body: bodyStr,
          signal: controller.signal,
        });
        const text = await res.text();
        let parsedJson: unknown = undefined;
        try {
          parsedJson = JSON.parse(text);
        } catch {
          // non-JSON response body
        }
        const out = { status: res.status, statusText: res.statusText, body: text, ...(parsedJson !== undefined ? { json: parsedJson } : {}) };
        return {
          ok: res.ok,
          output: out,
          json: parsedJson ?? out,
          error: res.ok ? undefined : `HTTP ${res.status} ${res.statusText}`,
          costEstimate: 0,
        };
      } catch (err) {
        return { ok: false, output: null, error: err instanceof Error ? err.message : String(err) };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    }

    case 'switch_router': {
      const cfg = node.data.config;
      const baseValue = inputs.input ?? inputs.text ?? exprCtx.input ?? inputs;
      for (const rule of cfg.rules ?? []) {
        const target = rule.field ? readSafePath(baseValue, rule.field) : baseValue;
        if (evaluateComparison(target, rule.operator, rule.value)) {
          const out = { branch: rule.id || rule.label, label: rule.label, value: baseValue };
          return { ok: true, output: out, json: out, costEstimate: 0 };
        }
      }
      const fallback = { branch: 'default', label: 'Default', value: baseValue };
      return { ok: true, output: fallback, json: fallback, costEstimate: 0 };
    }

    case 'loop_iterator': {
      const cfg = node.data.config;
      const maxIter = Math.min(200, Math.max(1, cfg.maxIterations ?? 25));
      const raw = inputs.input ?? inputs.items ?? inputs.text ?? exprCtx.input ?? [];
      let items: unknown[] = [];
      if (Array.isArray(raw)) {
        items = raw;
      } else if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (trimmed.startsWith('[')) {
          try {
            const parsed = JSON.parse(trimmed);
            items = Array.isArray(parsed) ? parsed : [raw];
          } catch {
            items = trimmed.split(cfg.separator ?? '\n').map((s) => s.trim()).filter(Boolean);
          }
        } else {
          items = trimmed.split(cfg.separator ?? '\n').map((s) => s.trim()).filter(Boolean);
        }
      } else {
        items = [raw];
      }
      const truncated = items.length > maxIter;
      const out = { items: items.slice(0, maxIter), total: items.length, truncated, maxIterations: maxIter };
      return { ok: true, output: out, json: out, costEstimate: 0 };
    }

    case 'merge_aggregator': {
      const cfg = node.data.config;
      const values = Object.entries(inputs).filter(([, v]) => v !== undefined && v !== null);
      if (cfg.mode === 'json_array') {
        const arr = values.map(([, v]) => v);
        return { ok: true, output: arr, json: arr, costEstimate: 0 };
      }
      if (cfg.mode === 'markdown_sections') {
        const md = values
          .map(([k, v]) => `## ${k}\n${typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v)}`)
          .join('\n\n');
        return { ok: true, output: md, costEstimate: 0 };
      }
      const sep = cfg.separator ?? '\n\n';
      const text = values
        .map(([, v]) => (typeof v === 'object' ? JSON.stringify(v) : String(v)))
        .join(sep);
      return { ok: true, output: text, costEstimate: 0 };
    }

    case 'delay_wait': {
      const cfg = node.data.config;
      const rawCfg = cfg as unknown as { duration?: number; durationMs?: number; unit?: 'ms' | 'seconds' | 'minutes' };
      const ms =
        typeof rawCfg.durationMs === 'number'
          ? Math.max(0, rawCfg.durationMs)
          : Math.max(
              0,
              (rawCfg.duration ?? 0) *
                (rawCfg.unit === 'minutes' ? 60_000 : rawCfg.unit === 'ms' ? 1 : 1_000),
            );
      if (signal?.aborted) {
        return { ok: false, output: null, error: 'Opóźnienie anulowane (AbortSignal).' };
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          clearTimeout(timer);
          resolve();
        };
        signal?.addEventListener('abort', onAbort, { once: true });
      });
      if (signal?.aborted || killSwitch.isStopped()) {
        return {
          ok: false,
          output: null,
          error: killSwitch.isStopped()
            ? 'Emergency Stop jest aktywny.'
            : 'Opóźnienie anulowane (AbortSignal).',
        };
      }
      const out = inputs.input ?? exprCtx.input ?? { waitedMs: ms };
      return { ok: true, output: out, json: out, costEstimate: 0 };
    }

    case 'transform_set': {
      const cfg = node.data.config;
      const raw = inputs.input ?? inputs.text ?? exprCtx.input ?? inputs;
      if (cfg.mode === 'json_path' && cfg.jsonPath) {
        const val = readSafePath(raw, cfg.jsonPath);
        return { ok: true, output: val, json: val, costEstimate: 0 };
      }
      if (cfg.mode === 'regex_replace' && cfg.pattern) {
        try {
          const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
          const replaced = text.replace(new RegExp(cfg.pattern, 'g'), cfg.replacement ?? '');
          return { ok: true, output: replaced, costEstimate: 0 };
        } catch (err) {
          return { ok: false, output: null, error: err instanceof Error ? err.message : 'Błędne wyrażenie regex.' };
        }
      }
      const out = resolveWorkflowTemplate(cfg.template ?? '{{input}}', {
        ...exprCtx,
        input: raw,
        inputs: { ...inputs, input: raw },
      });
      return { ok: true, output: out, costEstimate: 0 };
    }

    case 'filter_gate': {
      const cfg = node.data.config;
      const raw = inputs.input ?? inputs.text ?? exprCtx.input ?? inputs;
      const target = cfg.field ? readSafePath(raw, cfg.field) : raw;
      const passed = evaluateComparison(target, cfg.operator, cfg.value ?? '');
      if (!passed) {
        return { ok: true, status: 'filtered', output: null, costEstimate: 0 };
      }
      return { ok: true, output: raw, json: raw, costEstimate: 0 };
    }

    default:
      return { ok: true, output: inputs, costEstimate: 0 };
  }
}
