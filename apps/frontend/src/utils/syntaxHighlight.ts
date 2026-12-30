export type TokenKind =
  | 'plain'
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'type'
  | 'fn'
  | 'prop'
  | 'operator';

export interface CodeToken {
  kind: TokenKind;
  value: string;
}

const JS_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do',
  'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally', 'throw', 'new',
  'class', 'extends', 'implements', 'interface', 'type', 'enum', 'import', 'export',
  'from', 'default', 'async', 'await', 'of', 'in', 'typeof', 'instanceof', 'void',
  'true', 'false', 'null', 'undefined', 'this', 'super', 'as', 'satisfies', 'readonly',
]);

const PY_KEYWORDS = new Set([
  'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'break', 'continue',
  'try', 'except', 'finally', 'raise', 'import', 'from', 'as', 'pass', 'with', 'lambda',
  'yield', 'async', 'await', 'and', 'or', 'not', 'in', 'is', 'True', 'False', 'None',
  'global', 'nonlocal', 'assert', 'del',
]);

const SH_KEYWORDS = new Set([
  'if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac',
  'function', 'return', 'exit', 'export', 'local', 'echo', 'cd', 'ls', 'npm', 'npx',
  'node', 'git', 'python', 'pip', 'curl', 'sudo', 'true', 'false', 'set',
]);

const SQL_KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE',
  'CREATE', 'TABLE', 'ALTER', 'DROP', 'INDEX', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'ON',
  'AND', 'OR', 'NOT', 'NULL', 'PRIMARY', 'KEY', 'ORDER', 'BY', 'GROUP', 'LIMIT', 'AS',
]);

const COMMON_LANG_MAP: Record<string, 'js' | 'py' | 'sh' | 'json' | 'sql' | 'html' | 'css' | 'plain'> = {
  js: 'js', javascript: 'js', mjs: 'js', cjs: 'js', jsx: 'js',
  ts: 'js', typescript: 'js', tsx: 'js', mts: 'js', cts: 'js',
  go: 'js', rust: 'js', rs: 'js', java: 'js', c: 'js', cpp: 'js', cs: 'js',
  py: 'py', python: 'py',
  sh: 'sh', bash: 'sh', shell: 'sh', zsh: 'sh', ps1: 'sh', powershell: 'sh', pwsh: 'sh',
  json: 'json', jsonc: 'json',
  sql: 'sql', sqlite: 'sql', postgres: 'sql',
  html: 'html', xml: 'html', svg: 'html',
  css: 'css', scss: 'css',
};

export function normalizeLang(raw?: string): string {
  return (raw || '').trim().toLowerCase().split(/\s+/)[0] || '';
}

function getKeywords(family: string): Set<string> | null {
  if (family === 'js') return JS_KEYWORDS;
  if (family === 'py') return PY_KEYWORDS;
  if (family === 'sh') return SH_KEYWORDS;
  if (family === 'sql') return SQL_KEYWORDS;
  return null;
}

export function tokenizeLine(line: string, rawLang?: string): CodeToken[] {
  const lang = normalizeLang(rawLang);
  const family = COMMON_LANG_MAP[lang] ?? 'plain';
  if (family === 'plain' || line.length === 0) {
    return [{ kind: 'plain', value: line }];
  }

  const keywords = getKeywords(family);
  const tokens: CodeToken[] = [];
  let i = 0;

  while (i < line.length) {
    const ch = line[i];
    const next = line[i + 1] ?? '';

    // Comments
    if ((family === 'js' || family === 'css') && ch === '/' && next === '/') {
      tokens.push({ kind: 'comment', value: line.slice(i) });
      break;
    }
    if ((family === 'py' || family === 'sh') && ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      tokens.push({ kind: 'comment', value: line.slice(i) });
      break;
    }
    if (family === 'sql' && ch === '-' && next === '-') {
      tokens.push({ kind: 'comment', value: line.slice(i) });
      break;
    }

    // Strings
    if (ch === '"' || ch === "'" || (family === 'js' && ch === '`')) {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') { j += 2; continue; }
        if (line[j] === ch) { j += 1; break; }
        j += 1;
      }
      const val = line.slice(i, j);
      const isJsonKey = family === 'json' && /^\s*:/.test(line.slice(j));
      tokens.push({ kind: isJsonKey ? 'prop' : 'string', value: val });
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
      let j = i + 1;
      while (j < line.length && /[0-9._xXa-fA-F]/.test(line[j])) j += 1;
      tokens.push({ kind: 'number', value: line.slice(i, j) });
      i = j;
      continue;
    }

    // HTML tags
    if (family === 'html' && ch === '<') {
      const m = line.slice(i).match(/^<\/?[A-Za-z][\w:-]*/);
      if (m) {
        tokens.push({ kind: 'keyword', value: m[0] });
        i += m[0].length;
        continue;
      }
    }

    // Identifiers / keywords / function calls
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_$-]/.test(line[j]) && !(family !== 'css' && family !== 'sh' && line[j] === '-')) {
        j += 1;
      }
      const word = line.slice(i, j);
      if (family === 'json' && (word === 'true' || word === 'false' || word === 'null')) {
        tokens.push({ kind: 'keyword', value: word });
      } else if (keywords && (keywords.has(word) || (family === 'sql' && keywords.has(word.toUpperCase())))) {
        tokens.push({ kind: 'keyword', value: word });
      } else if (line[j] === '(') {
        tokens.push({ kind: 'fn', value: word });
      } else if (family === 'css' && line[j] === ':') {
        tokens.push({ kind: 'prop', value: word });
      } else if (family === 'js' && /^[A-Z][A-Za-z0-9_]*$/.test(word)) {
        tokens.push({ kind: 'type', value: word });
      } else {
        tokens.push({ kind: 'plain', value: word });
      }
      i = j;
      continue;
    }

    // Operators / punctuation
    if (/[=+\-*/<>!&|?:;.,()[\]{}]/.test(ch)) {
      tokens.push({ kind: /[=+\-*/<>!&|]/.test(ch) ? 'operator' : 'plain', value: ch });
      i += 1;
      continue;
    }

    // Whitespace / other
    let j = i + 1;
    while (j < line.length && !/[A-Za-z0-9_$"'\`#/<>=+\-*!&|?:;.,()[\]{}]/.test(line[j])) j += 1;
    tokens.push({ kind: 'plain', value: line.slice(i, j) });
    i = j;
  }

  return tokens;
}

export const TOKEN_CLASSES: Record<TokenKind, string> = {
  plain: 'text-zinc-200',
  keyword: 'text-sky-300',
  string: 'text-emerald-300',
  comment: 'text-zinc-500 italic',
  number: 'text-amber-300',
  type: 'text-violet-300',
  fn: 'text-blue-200',
  prop: 'text-teal-300',
  operator: 'text-zinc-400',
};
