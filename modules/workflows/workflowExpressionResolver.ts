export interface WorkflowNodeOutputEntry {
  output?: unknown;
  json?: unknown;
  label?: string;
}

export interface ExpressionContext {
  input?: unknown;
  inputs?: Record<string, unknown>;
  nodes?: Record<string, WorkflowNodeOutputEntry>;
  variables?: Record<string, unknown>;
}

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const MUSTACHE_RE = /\{\{([\s\S]*?)\}\}/g;

function isForbiddenSegment(seg: string): boolean {
  return FORBIDDEN_SEGMENTS.has(seg);
}

/**
 * Safely tokenizes a dot/bracket property path (e.g. `a.b[0].c` or `["Nazwa"].json.pole`)
 * without eval() or new Function().
 */
export function parsePathSegments(pathExpr: string): string[] | null {
  const segments: string[] = [];
  let i = 0;
  const len = pathExpr.length;

  while (i < len) {
    while (i < len && (pathExpr[i] === ' ' || pathExpr[i] === '\t' || pathExpr[i] === '.')) {
      i++;
    }
    if (i >= len) break;

    if (pathExpr[i] === '[') {
      i++;
      while (i < len && (pathExpr[i] === ' ' || pathExpr[i] === '\t')) i++;
      if (pathExpr[i] === '"' || pathExpr[i] === "'") {
        const quote = pathExpr[i++];
        let seg = '';
        while (i < len && pathExpr[i] !== quote) {
          if (pathExpr[i] === '\\' && i + 1 < len) {
            i++;
          }
          seg += pathExpr[i++];
        }
        if (pathExpr[i] !== quote) return null;
        i++;
        while (i < len && (pathExpr[i] === ' ' || pathExpr[i] === '\t')) i++;
        if (pathExpr[i] !== ']') return null;
        i++;
        if (isForbiddenSegment(seg)) return null;
        segments.push(seg);
      } else {
        let seg = '';
        while (i < len && pathExpr[i] !== ']') {
          seg += pathExpr[i++];
        }
        if (pathExpr[i] !== ']') return null;
        i++;
        const trimmed = seg.trim();
        if (!trimmed || isForbiddenSegment(trimmed)) return null;
        segments.push(trimmed);
      }
    } else {
      let seg = '';
      while (i < len && pathExpr[i] !== '.' && pathExpr[i] !== '[' && pathExpr[i] !== ' ' && pathExpr[i] !== '\t') {
        seg += pathExpr[i++];
      }
      if (!seg) return null;
      if (isForbiddenSegment(seg)) return null;
      segments.push(seg);
    }
  }

  return segments;
}

/**
 * Safely reads a nested property path from an object/array, blocking prototype pollution.
 */
export function readSafePath(root: unknown, pathExpr: string): unknown {
  if (!pathExpr.trim()) return root;
  const segments = parsePathSegments(pathExpr);
  if (!segments) return undefined;

  let cur: unknown = root;
  for (const seg of segments) {
    if (isForbiddenSegment(seg)) return undefined;
    if (cur === null || cur === undefined || typeof cur !== 'object') {
      return undefined;
    }
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(seg)) return undefined;
      const idx = Number(seg);
      cur = idx >= 0 && idx < cur.length ? cur[idx] : undefined;
    } else {
      const record = cur as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(record, seg)) {
        return undefined;
      }
      cur = record[seg];
    }
  }
  return cur;
}

function findNodeEntryByLabel(
  nodes: Record<string, WorkflowNodeOutputEntry> | undefined,
  label: string,
): WorkflowNodeOutputEntry | undefined {
  if (!nodes) return undefined;
  const target = label.trim().toLowerCase();
  for (const [id, entry] of Object.entries(nodes)) {
    if (id.toLowerCase() === target) return entry;
    if (entry?.label && entry.label.trim().toLowerCase() === target) return entry;
  }
  return undefined;
}

function extractNodeRoot(entry: WorkflowNodeOutputEntry | undefined, prop?: string): unknown {
  if (!entry) return undefined;
  if (!prop || prop === 'output') return entry.output ?? entry.json;
  if (prop === 'json') return entry.json ?? entry.output;
  return undefined;
}

function getMainInput(ctx: ExpressionContext): unknown {
  if (ctx.input !== undefined) return ctx.input;
  if (ctx.inputs && Object.prototype.hasOwnProperty.call(ctx.inputs, 'input')) {
    return ctx.inputs.input;
  }
  if (ctx.inputs && Object.prototype.hasOwnProperty.call(ctx.inputs, 'text')) {
    return ctx.inputs.text;
  }
  return ctx.inputs;
}

/**
 * Evaluates a single expression (with or without surrounding `{{ }}`) against ExpressionContext.
 * Zero eval() / new Function(). Prototype pollution safe.
 */
export function resolveWorkflowExpression(expr: string, ctx: ExpressionContext): unknown {
  let raw = expr.trim();
  if (raw.startsWith('{{') && raw.endsWith('}}')) {
    raw = raw.slice(2, -2).trim();
  }
  if (!raw) return undefined;

  // Reject any forbidden segment anywhere as a fast safeguard
  const segments = parsePathSegments(raw);
  if (!segments || segments.length === 0) return undefined;

  // 1. {{ input }} / {{ $json }} / {{ input.foo[0] }} / {{ $json.foo[0] }}
  if (segments[0] === '$json' || segments[0] === 'input') {
    const base = getMainInput(ctx);
    if (segments.length === 1) return base;
    return readSafePath(base, raw.slice(segments[0].length));
  }

  // 2. {{ $node["Nazwa Noda"].json.pole }} / {{ $node["Nazwa Noda"].output }}
  if (segments[0] === '$node') {
    const nodeName = segments[1];
    if (!nodeName) return undefined;
    const entry = findNodeEntryByLabel(ctx.nodes, nodeName);
    if (!entry) return undefined;
    const mode = segments[2];
    const base = mode === 'json' || mode === 'output'
      ? extractNodeRoot(entry, mode)
      : extractNodeRoot(entry, 'json');
    const rest = mode === 'json' || mode === 'output' ? segments.slice(3) : segments.slice(2);
    return rest.length > 0 ? readSafePath(base, rest.map((s) => (/^\d+$/.test(s) ? `[${s}]` : `[${JSON.stringify(s)}]`)).join('')) : base;
  }

  // 3. {{ nodes.<nodeId>.output }} / {{ nodes.<nodeId>.json.pole[0] }}
  if (segments[0] === 'nodes') {
    const nodeId = segments[1];
    if (!nodeId || !ctx.nodes) return undefined;
    const entry = Object.prototype.hasOwnProperty.call(ctx.nodes, nodeId)
      ? ctx.nodes[nodeId]
      : undefined;
    if (!entry) return undefined;
    const mode = segments[2];
    const base = mode === 'json' || mode === 'output'
      ? extractNodeRoot(entry, mode)
      : extractNodeRoot(entry, 'output');
    const rest = mode === 'json' || mode === 'output' ? segments.slice(3) : segments.slice(2);
    return rest.length > 0 ? readSafePath(base, rest.map((s) => (/^\d+$/.test(s) ? `[${s}]` : `[${JSON.stringify(s)}]`)).join('')) : base;
  }

  // 4. {{ vars.<klucz> }}
  if (segments[0] === 'vars') {
    const rest = raw.slice('vars'.length);
    return readSafePath(ctx.variables ?? {}, rest);
  }

  // 5. {{ <klucz> }} -> variables first, then inputs
  if (ctx.variables && Object.prototype.hasOwnProperty.call(ctx.variables, segments[0])) {
    return readSafePath(ctx.variables, raw);
  }
  if (ctx.inputs && Object.prototype.hasOwnProperty.call(ctx.inputs, segments[0])) {
    return readSafePath(ctx.inputs, raw);
  }
  return undefined;
}

/**
 * Replaces all `{{ ... }}` placeholders in a template string using ExpressionContext.
 */
export function resolveWorkflowTemplate(template: string, ctx: ExpressionContext): string {
  if (!template || !template.includes('{{')) return template;
  return template.replace(MUSTACHE_RE, (_match, inner: string) => {
    const resolved = resolveWorkflowExpression(inner, ctx);
    if (resolved === undefined || resolved === null) return '';
    if (typeof resolved === 'object') {
      try {
        return JSON.stringify(resolved);
      } catch {
        return '';
      }
    }
    return String(resolved);
  });
}

function resolveValueRecursive(val: unknown, ctx: ExpressionContext): unknown {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    const singleExpr = trimmed.match(/^\{\{([\s\S]*?)\}\}$/);
    if (singleExpr && !singleExpr[1].includes('{{') && !singleExpr[1].includes('}}')) {
      const resolved = resolveWorkflowExpression(singleExpr[1], ctx);
      return resolved !== undefined ? resolved : '';
    }
    return resolveWorkflowTemplate(val, ctx);
  }
  if (Array.isArray(val)) {
    return val.map((item) => resolveValueRecursive(item, ctx));
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (isForbiddenSegment(k)) continue;
      out[k] = resolveValueRecursive(v, ctx);
    }
    return out;
  }
  return val;
}

/**
 * Recursively resolves all `{{ ... }}` expressions inside strings, arrays, and nested objects.
 */
export function resolveWorkflowArgs(
  args: Record<string, unknown>,
  ctx: ExpressionContext,
): Record<string, unknown> {
  if (!args || typeof args !== 'object') return {};
  return resolveValueRecursive(args, ctx) as Record<string, unknown>;
}
