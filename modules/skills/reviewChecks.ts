export type ReviewSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';

export interface ReviewFinding {
  id: string;
  severity: ReviewSeverity;
  category: 'syntax' | 'bug' | 'security' | 'consistency' | 'structure' | 'requirement' | 'quality';
  file: string;
  line?: number;
  title: string;
  evidence: string;
  rationale: string;
  recommendation: string;
}

export interface ReviewInputFile {
  name: string;
  content: string;
  kind?: 'code' | 'document' | 'config';
}

interface PatternRule {
  severity: ReviewSeverity;
  category: ReviewFinding['category'];
  title: string;
  regex: RegExp;
  rationale: string;
  recommendation: string;
  langs?: Array<'js' | 'py' | 'doc' | 'any'>;
  skipCommentLines?: boolean;
}

const CODE_RULES: PatternRule[] = [
  {
    severity: 'CRITICAL',
    category: 'security',
    title: 'Hardcoded secret / API key / password literal',
    regex: /\b(?:api[_-]?key|secret|password|passwd|auth[_-]?token|private[_-]?key)\s*[:=]\s*['"`][A-Za-z0-9_\-./+=]{8,}['"`]/i,
    rationale: 'Hardcoding credentials in source code risks accidental exposure via VCS, logs, or builds.',
    recommendation: 'Move secrets to environment variables or an encrypted vault (e.g. `.env` ignored by git).',
    langs: ['any'],
    skipCommentLines: true,
  },
  {
    severity: 'CRITICAL',
    category: 'security',
    title: 'Dynamic code execution (`eval` / `new Function` / `exec`)',
    regex: /\b(?:eval\s*\(|new\s+Function\s*\(|(?<!\.)exec\s*\()/,
    rationale: 'Executing dynamically constructed strings allows arbitrary code injection if input is untrusted.',
    recommendation: 'Replace dynamic execution with explicit parsing, a safe map/switch dispatch, or strict sandboxing.',
    langs: ['js', 'py'],
    skipCommentLines: true,
  },
  {
    severity: 'HIGH',
    category: 'security',
    title: 'Unsafe shell execution (`shell=True` / `execSync` / `child_process.exec`)',
    regex: /\b(?:shell\s*=\s*True|execSync\s*\(|child_process['"`]\).*\.exec\s*\(|os\.system\s*\()/,
    rationale: 'Passing strings through a shell enables command injection when arguments contain untrusted data.',
    recommendation: 'Use `spawn`/`execFile` or `subprocess.run([...], shell=False)` with validated argument arrays.',
    langs: ['js', 'py'],
    skipCommentLines: true,
  },
  {
    severity: 'HIGH',
    category: 'security',
    title: 'Possible SQL injection via string interpolation/concatenation',
    regex: /\b(?:SELECT|INSERT|UPDATE|DELETE)\b[\s\S]{0,60}(?:\$\{[^}]+\}|'\s*\+\s*[a-zA-Z_]|"\s*\+\s*[a-zA-Z_]|f['"])/i,
    rationale: 'Interpolating variables directly into SQL statements allows attackers to alter query structure.',
    recommendation: 'Use parameterized queries / prepared statements with bound parameters.',
    langs: ['js', 'py'],
    skipCommentLines: true,
  },
  {
    severity: 'HIGH',
    category: 'security',
    title: 'Potential XSS sink (`dangerouslySetInnerHTML` / `innerHTML =`)',
    regex: /\b(?:dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\s*\()/,
    rationale: 'Injecting raw HTML strings without strict sanitization exposes the app to cross-site scripting.',
    recommendation: 'Render escaped text nodes or sanitize HTML with a trusted sanitizer before insertion.',
    langs: ['js'],
    skipCommentLines: true,
  },
  {
    severity: 'HIGH',
    category: 'security',
    title: 'Unsafe deserialization (`pickle.loads` / `yaml.load`)',
    regex: /\b(?:pickle\.loads?\s*\(|yaml\.load\s*\((?![^)]*SafeLoader))/,
    rationale: 'Unsafe deserialization can execute arbitrary code when processing untrusted payloads.',
    recommendation: 'Use `json.loads` or `yaml.safe_load` instead of unsafe loaders.',
    langs: ['py'],
    skipCommentLines: true,
  },
  {
    severity: 'MEDIUM',
    category: 'security',
    title: 'Weak cryptographic hash (`md5` / `sha1`)',
    regex: /\b(?:createHash\s*\(\s*['"](?:md5|sha1)['"]|hashlib\.(?:md5|sha1)\s*\()/i,
    rationale: 'MD5 and SHA-1 are vulnerable to collision attacks and unsuitable for security-sensitive hashing.',
    recommendation: 'Use SHA-256/SHA-512 for integrity checks or Argon2/scrypt/bcrypt for passwords.',
    langs: ['js', 'py'],
    skipCommentLines: true,
  },
  {
    severity: 'HIGH',
    category: 'bug',
    title: 'Division by literal zero',
    regex: /(?:^|[^\w/])\/\s*0(?![.\d])/,
    rationale: 'Dividing by zero produces `Infinity`/`NaN` in JavaScript or raises `ZeroDivisionError` in Python.',
    recommendation: 'Guard the denominator before dividing and handle the zero case explicitly.',
    langs: ['js', 'py'],
    skipCommentLines: true,
  },
  {
    severity: 'HIGH',
    category: 'bug',
    title: 'Assignment inside conditional (`if (a = b)`)',
    regex: /\bif\s*\(\s*[a-zA-Z_$][\w$]*\s*=\s*[^=]/,
    rationale: 'A single `=` assigns a value instead of comparing, often causing silent logic bugs.',
    recommendation: 'Use strict equality (`===`) unless assignment is intentional and clearly documented.',
    langs: ['js'],
    skipCommentLines: true,
  },
  {
    severity: 'MEDIUM',
    category: 'bug',
    title: 'Mutable default argument in Python function',
    regex: /\bdef\s+[a-zA-Z_]\w*\s*\([^)]*=\s*(?:\[\s*\]|\{\s*\})/,
    rationale: 'Mutable defaults are shared across all calls to the function, causing state leakage between invocations.',
    recommendation: 'Default to `None` and initialize the list/dict inside the function body.',
    langs: ['py'],
    skipCommentLines: true,
  },
  {
    severity: 'MEDIUM',
    category: 'bug',
    title: 'Empty `catch` block swallows errors silently',
    regex: /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/,
    rationale: 'Silently ignoring exceptions hides failures and makes debugging unreliable.',
    recommendation: 'Log, rethrow, or explicitly return an error status with a brief comment if ignoring is intended.',
    langs: ['js'],
    skipCommentLines: true,
  },
  {
    severity: 'MEDIUM',
    category: 'bug',
    title: 'Bare `except:` clause catches system exits and keyboard interrupts',
    regex: /^\s*except\s*:/,
    rationale: 'A bare `except:` catches `BaseException` including `KeyboardInterrupt` and `SystemExit`, masking bugs.',
    recommendation: 'Catch specific exception types (e.g. `except ValueError:`) or at minimum `except Exception as exc:`.',
    langs: ['py'],
    skipCommentLines: true,
  },
  {
    severity: 'LOW',
    category: 'quality',
    title: 'Loose equality (`==` / `!=`) in JS/TS',
    regex: /[^=!]==[^=]|[^!]!=[^=]/,
    rationale: 'Loose equality performs implicit type coercion, which can hide edge-case bugs.',
    recommendation: 'Prefer strict equality (`===` / `!==`).',
    langs: ['js'],
    skipCommentLines: true,
  },
  {
    severity: 'INFO',
    category: 'consistency',
    title: 'Unresolved placeholder (`TODO` / `FIXME` / `HACK` / `TBD`)',
    regex: /\b(?:TODO|FIXME|HACK|XXX|TBD)\b/,
    rationale: 'Markers indicate incomplete work or temporary workarounds that should be tracked or resolved.',
    recommendation: 'Verify whether this item must be completed before delivery.',
    langs: ['any'],
    skipCommentLines: false,
  },
];

function detectLang(name: string, kind?: ReviewInputFile['kind']): 'js' | 'py' | 'doc' | 'other' {
  const lower = name.toLowerCase();
  if (kind === 'document' || /\.(md|txt|rst|adoc)$/.test(lower)) return 'doc';
  if (/\.(js|jsx|ts|tsx|mjs|cjs)$/.test(lower)) return 'js';
  if (/\.py$/.test(lower)) return 'py';
  return 'other';
}

function isCommentLine(line: string, lang: ReturnType<typeof detectLang>): boolean {
  const t = line.trim();
  if (!t) return false;
  if (lang === 'js') return t.startsWith('//') || t.startsWith('/*') || t.startsWith('*');
  if (lang === 'py') return t.startsWith('#');
  return false;
}

function checkBalancedDelimiters(file: ReviewInputFile): ReviewFinding | null {
  const lang = detectLang(file.name, file.kind);
  if (lang !== 'js' && lang !== 'py') return null;
  const pairs: Record<string, string> = { '(': ')', '{': '}', '[': ']' };
  const closers = new Set(Object.values(pairs));
  const stack: Array<{ ch: string; line: number }> = [];
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  const lines = file.content.split(/\r?\n/);

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    if (lang === 'py' && line.trim().startsWith('#')) continue;
    for (let ci = 0; ci < line.length; ci++) {
      const ch = line[ci];
      const prev = ci > 0 ? line[ci - 1] : '';
      if (lang === 'js' && !inSingle && !inDouble && !inBacktick && ch === '/' && line[ci + 1] === '/') break;
      if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') inSingle = !inSingle;
      else if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') inDouble = !inDouble;
      else if (lang === 'js' && ch === '`' && !inSingle && !inDouble && prev !== '\\') inBacktick = !inBacktick;
      else if (!inSingle && !inDouble && !inBacktick) {
        if (ch in pairs) stack.push({ ch, line: li + 1 });
        else if (closers.has(ch)) {
          const top = stack.pop();
          if (!top || pairs[top.ch] !== ch) {
            return {
              id: '',
              severity: 'CRITICAL',
              category: 'syntax',
              file: file.name,
              line: li + 1,
              title: `Unmatched delimiter "${ch}"`,
              evidence: line.trim().slice(0, 140),
              rationale: 'Mismatched brackets/braces/parentheses prevent the file from parsing correctly.',
              recommendation: `Check opening/closing delimiter pairing near line ${li + 1}.`,
            };
          }
        }
      }
    }
  }
  if (stack.length > 0) {
    const open = stack[stack.length - 1];
    return {
      id: '',
      severity: 'CRITICAL',
      category: 'syntax',
      file: file.name,
      line: open.line,
      title: `Unclosed delimiter "${open.ch}"`,
      evidence: (lines[open.line - 1] ?? '').trim().slice(0, 140),
      rationale: 'An unclosed bracket/brace/parenthesis causes a syntax error.',
      recommendation: `Close "${open.ch}" opened on line ${open.line}.`,
    };
  }
  return null;
}

export function analyzeFileStatic(file: ReviewInputFile): ReviewFinding[] {
  const findings: ReviewFinding[] = [];
  const lang = detectLang(file.name, file.kind);
  const lines = file.content.split(/\r?\n/);

  if (file.name.toLowerCase().endsWith('.json')) {
    try {
      JSON.parse(file.content);
    } catch (err) {
      findings.push({
        id: '',
        severity: 'CRITICAL',
        category: 'syntax',
        file: file.name,
        title: 'Invalid JSON syntax',
        evidence: err instanceof Error ? err.message : String(err),
        rationale: 'Malformed JSON cannot be parsed by standard consumers.',
        recommendation: 'Fix syntax errors (commas, quotes, braces) and re-validate JSON.',
      });
    }
  }

  const delimIssue = checkBalancedDelimiters(file);
  if (delimIssue) findings.push(delimIssue);

  if (lines.length > 300 && lang !== 'doc') {
    findings.push({
      id: '',
      severity: 'INFO',
      category: 'structure',
      file: file.name,
      title: `Large source file (${lines.length} lines)`,
      evidence: `Total lines: ${lines.length}`,
      rationale: 'Very long files are harder to maintain and may exceed repository modularity guidelines.',
      recommendation: 'Consider splitting coherent helpers into smaller focused modules.',
    });
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const comment = isCommentLine(line, lang);
    for (const rule of CODE_RULES) {
      if (rule.skipCommentLines && comment) continue;
      if (rule.langs && !rule.langs.includes('any')) {
        if (lang === 'doc' && !rule.langs.includes('doc')) continue;
        if (lang === 'other' && !rule.langs.includes('any')) continue;
        if ((lang === 'js' || lang === 'py') && !rule.langs.includes(lang)) continue;
      }
      if (rule.regex.test(line)) {
        findings.push({
          id: '',
          severity: rule.severity,
          category: rule.category,
          file: file.name,
          line: i + 1,
          title: rule.title,
          evidence: line.trim().slice(0, 160),
          rationale: rule.rationale,
          recommendation: rule.recommendation,
        });
      }
    }
  }

  // Document-specific checks
  if (lang === 'doc') {
    const headings = lines.filter((l) => /^#{1,6}\s+/.test(l)).length;
    if (file.content.length > 1500 && headings === 0) {
      findings.push({
        id: '',
        severity: 'LOW',
        category: 'consistency',
        file: file.name,
        title: 'Long document without headings',
        evidence: `${file.content.length} chars, 0 markdown headings`,
        rationale: 'Unstructured long documents are harder to scan and verify against requirements.',
        recommendation: 'Add clear section headings separating scope, facts, decisions, and open items.',
      });
    }
  }

  return findings;
}

export function checkRequirementsCoverage(
  requirementsText: string,
  files: ReviewInputFile[],
): ReviewFinding[] {
  const clean = requirementsText.trim();
  if (!clean || files.length === 0) return [];
  const findings: ReviewFinding[] = [];
  const corpus = files.map((f) => f.content.toLowerCase()).join('\n');
  const lines = clean.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^(?:[-*•]|\d+[.)])\s+/.test(l));
  for (const req of lines.slice(0, 10)) {
    const keywords = req
      .replace(/^(?:[-*•]|\d+[.)])\s+/, '')
      .toLowerCase()
      .split(/[^\p{L}\p{N}_-]+/u)
      .filter((w) => w.length >= 5);
    if (keywords.length === 0) continue;
    const matched = keywords.filter((kw) => corpus.includes(kw));
    if (matched.length === 0) {
      findings.push({
        id: '',
        severity: 'MEDIUM',
        category: 'requirement',
        file: '(requirements)',
        title: 'Requirement keyword not found in reviewed inputs',
        evidence: req.slice(0, 140),
        rationale: `None of the significant terms (${keywords.slice(0, 4).join(', ')}) appear verbatim in the reviewed files.`,
        recommendation: 'Manually confirm whether this requirement is implemented elsewhere or missing.',
      });
    }
  }
  return findings;
}
