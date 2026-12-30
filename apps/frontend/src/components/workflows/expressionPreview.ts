export interface NodeOutputPreview {
  output?: unknown;
  json?: unknown;
  label?: string;
}

export interface PreviewExpressionContext {
  input?: unknown;
  inputs?: Record<string, unknown>;
  nodes?: Record<string, NodeOutputPreview>;
  variables?: Record<string, unknown>;
}

export interface SchemaTreeItem {
  key: string;
  type: 'T' | '#' | '✓' | '[]' | '{}' | 'null';
  expr: string;
  preview: string;
  depth: number;
}

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const MUSTACHE_RE = /\{\{([\s\S]*?)\}\}/g;

function parseSegments(pathExpr: string): string[] | null {
  const segments: string[] = [];
  let i = 0;
  const len = pathExpr.length;

  while (i < len) {
    while (i < len && (pathExpr[i] === ' ' || pathExpr[i] === '\t' || pathExpr[i] === '.')) i++;
    if (i >= len) break;

    if (pathExpr[i] === '[') {
      i++;
      while (i < len && (pathExpr[i] === ' ' || pathExpr[i] === '\t')) i++;
      if (pathExpr[i] === '"' || pathExpr[i] === "'") {
        const quote = pathExpr[i++];
        let seg = '';
        while (i < len && pathExpr[i] !== quote) {
          if (pathExpr[i] === '\\' && i + 1 < len) i++;
          seg += pathExpr[i++];
        }
        if (pathExpr[i] !== quote) return null;
        i++;
        while (i < len && (pathExpr[i] === ' ' || pathExpr[i] === '\t')) i++;
        if (pathExpr[i] !== ']') return null;
        i++;
        if (FORBIDDEN_SEGMENTS.has(seg)) return null;
        segments.push(seg);
      } else {
        let seg = '';
        while (i < len && pathExpr[i] !== ']') seg += pathExpr[i++];
        if (pathExpr[i] !== ']') return null;
        i++;
        const trimmed = seg.trim();
        if (!trimmed || FORBIDDEN_SEGMENTS.has(trimmed)) return null;
        segments.push(trimmed);
      }
    } else {
      let seg = '';
      while (i < len && pathExpr[i] !== '.' && pathExpr[i] !== '[' && pathExpr[i] !== ' ' && pathExpr[i] !== '\t') {
        seg += pathExpr[i++];
      }
      if (!seg || FORBIDDEN_SEGMENTS.has(seg)) return null;
      segments.push(seg);
    }
  }
  return segments;
}

function readSafe(root: unknown, segments: string[]): unknown {
  let cur: unknown = root;
  for (const seg of segments) {
    if (FORBIDDEN_SEGMENTS.has(seg) || cur === null || cur === undefined || typeof cur !== 'object') {
      return undefined;
    }
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(seg)) return undefined;
      const idx = Number(seg);
      cur = idx >= 0 && idx < cur.length ? cur[idx] : undefined;
    } else {
      const rec = cur as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(rec, seg)) return undefined;
      cur = rec[seg];
    }
  }
  return cur;
}

function findByLabel(nodes: Record<string, NodeOutputPreview> | undefined, name: string): NodeOutputPreview | undefined {
  if (!nodes) return undefined;
  const target = name.trim().toLowerCase();
  for (const [id, entry] of Object.entries(nodes)) {
    if (id.toLowerCase() === target || entry?.label?.trim().toLowerCase() === target) return entry;
  }
  return undefined;
}

export function resolvePreviewExpression(expr: string, ctx: PreviewExpressionContext): unknown {
  let raw = expr.trim();
  if (raw.startsWith('{{') && raw.endsWith('}}')) raw = raw.slice(2, -2).trim();
  const segments = parseSegments(raw);
  if (!segments || segments.length === 0) return undefined;

  if (segments[0] === '$json' || segments[0] === 'input') {
    const base = ctx.input !== undefined ? ctx.input : ctx.inputs?.input ?? ctx.inputs?.text;
    return segments.length === 1 ? base : readSafe(base, segments.slice(1));
  }
  if (segments[0] === '$node') {
    const entry = findByLabel(ctx.nodes, segments[1] ?? '');
    if (!entry) return undefined;
    const mode = segments[2];
    const base = mode === 'output' ? (entry.output ?? entry.json) : (entry.json ?? entry.output);
    const rest = mode === 'output' || mode === 'json' ? segments.slice(3) : segments.slice(2);
    return rest.length > 0 ? readSafe(base, rest) : base;
  }
  if (segments[0] === 'nodes') {
    const nodeId = segments[1] ?? '';
    if (!ctx.nodes || !Object.prototype.hasOwnProperty.call(ctx.nodes, nodeId)) return undefined;
    const entry = ctx.nodes[nodeId];
    const mode = segments[2];
    const base = mode === 'json' ? (entry.json ?? entry.output) : (entry.output ?? entry.json);
    const rest = mode === 'output' || mode === 'json' ? segments.slice(3) : segments.slice(2);
    return rest.length > 0 ? readSafe(base, rest) : base;
  }
  if (segments[0] === 'vars') return readSafe(ctx.variables ?? {}, segments.slice(1));
  if (ctx.variables && Object.prototype.hasOwnProperty.call(ctx.variables, segments[0])) {
    return readSafe(ctx.variables, segments);
  }
  if (ctx.inputs && Object.prototype.hasOwnProperty.call(ctx.inputs, segments[0])) {
    return readSafe(ctx.inputs, segments);
  }
  return undefined;
}

export function resolvePreviewTemplate(template: string, ctx: PreviewExpressionContext): string {
  if (!template || !template.includes('{{')) return template;
  return template.replace(MUSTACHE_RE, (_m, inner: string) => {
    const val = resolvePreviewExpression(inner, ctx);
    if (val === undefined || val === null) return '';
    if (typeof val === 'object') {
      try { return JSON.stringify(val); } catch { return ''; }
    }
    return String(val);
  });
}

function getValueType(val: unknown): SchemaTreeItem['type'] {
  if (val === null || val === undefined) return 'null';
  if (Array.isArray(val)) return '[]';
  if (typeof val === 'object') return '{}';
  if (typeof val === 'number') return '#';
  if (typeof val === 'boolean') return '✓';
  return 'T';
}

function shortPreview(val: unknown): string {
  if (val === null) return 'null';
  if (val === undefined) return 'undefined';
  if (typeof val === 'string') return val.length > 42 ? `${val.slice(0, 42)}…` : val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) return `[${val.length} items]`;
  return `{${Object.keys(val as object).length} keys}`;
}

export function extractSchemaTree(data: unknown, baseExpr: string, maxDepth = 4): SchemaTreeItem[] {
  const items: SchemaTreeItem[] = [];
  const walk = (val: unknown, pathExpr: string, key: string, depth: number) => {
    if (items.length >= 60 || depth > maxDepth) return;
    const type = getValueType(val);
    items.push({ key, type, expr: `{{ ${pathExpr} }}`, preview: shortPreview(val), depth });
    if (depth === maxDepth) return;
    if (Array.isArray(val)) {
      val.slice(0, 3).forEach((el, idx) => walk(el, `${pathExpr}[${idx}]`, `[${idx}]`, depth + 1));
    } else if (val && typeof val === 'object') {
      for (const [k, v] of Object.entries(val as Record<string, unknown>).slice(0, 15)) {
        if (FORBIDDEN_SEGMENTS.has(k)) continue;
        const nextPath = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k) ? `${pathExpr}.${k}` : `${pathExpr}[${JSON.stringify(k)}]`;
        walk(v, nextPath, k, depth + 1);
      }
    }
  };
  walk(data, baseExpr, baseExpr, 0);
  return items;
}
