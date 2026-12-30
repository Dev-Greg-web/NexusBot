export function wrapHtmlSnippet(snippet: string): string {
  const trimmed = snippet.trim();
  if (/<!doctype html|<html[\s>]/i.test(trimmed)) return trimmed;
  return `<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<script src="https://cdn.tailwindcss.com"></script>
<style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0b101b;color:#f1f5f9;}</style>
</head>
<body>${trimmed}</body>
</html>`;
}

export function wrapReactTsxForPreview(rawCode: string): string {
  const stripped = rawCode
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*export\s+default\s+function\s+([A-Za-z0-9_]+)/m, 'function $1')
    .replace(/^\s*export\s+default\s+class\s+([A-Za-z0-9_]+)/m, 'class $1')
    .replace(/^\s*export\s+default\s+([A-Za-z0-9_]+)\s*;?\s*$/m, 'const __DefaultExport__ = $1;')
    .replace(/^\s*export\s+(?=(?:const|let|var|function|class|type|interface)\b)/gm, '');

  const fnMatch = rawCode.match(/export\s+default\s+(?:function|class)\s+([A-Za-z0-9_]+)/);
  const idMatch = rawCode.match(/export\s+default\s+([A-Za-z0-9_]+)\s*;?/);
  const anyCompMatch = rawCode.match(/(?:function|const)\s+([A-Z][A-Za-z0-9_]*)\b/);
  const compName = fnMatch?.[1] ?? (idMatch?.[1] && idMatch[1] !== 'function' ? idMatch[1] : undefined) ?? anyCompMatch?.[1] ?? 'App';

  const safeJsonCode = JSON.stringify(stripped).replace(/<\/script>/gi, '<\\/script>');
  return `<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<script src="https://cdn.tailwindcss.com"></script>
<script crossorigin src="https://unpkg.com/react@18/umd/react.production.min.js"></script>
<script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script>
<script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
<style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0b101b;color:#f1f5f9;min-height:100vh;}</style>
</head>
<body>
<div id="root"></div>
<script>
(function(){
  const source = ${safeJsonCode};
  const showError = (err) => {
    const root = document.getElementById('root');
    if (root) {
      root.innerHTML = '<pre style="margin:16px;padding:16px;border-radius:12px;border:1px solid #ef4444;background:#1f1113;color:#fca5a5;white-space:pre-wrap;font-size:12px;">Błąd podglądu React/TSX:\n' + String(err && (err.stack || err.message) || err) + '</pre>';
    }
  };
  try {
    const transformed = Babel.transform(source, { presets: ['react', 'typescript'] }).code;
    const { useState, useEffect, useMemo, useCallback, useRef, useReducer, createContext, useContext, Fragment } = React;
    class ErrorBoundary extends React.Component {
      constructor(p){ super(p); this.state = { err: null }; }
      static getDerivedStateFromError(err){ return { err }; }
      render(){ return this.state.err ? React.createElement('pre', { style: { margin:16, padding:16, borderRadius:12, border:'1px solid #ef4444', background:'#1f1113', color:'#fca5a5', whiteSpace:'pre-wrap', fontSize:12 } }, String(this.state.err)) : this.props.children; }
    }
    const runner = new Function(
      'React','useState','useEffect','useMemo','useCallback','useRef','useReducer','createContext','useContext','Fragment',
      transformed + '\\nreturn (typeof ${compName} !== "undefined" ? ${compName} : (typeof __DefaultExport__ !== "undefined" ? __DefaultExport__ : null));'
    );
    const Comp = runner(React, useState, useEffect, useMemo, useCallback, useRef, useReducer, createContext, useContext, Fragment);
    if (!Comp) throw new Error('Nie znaleziono komponentu React (${compName}).');
    ReactDOM.createRoot(document.getElementById('root')).render(
      React.createElement(ErrorBoundary, null, React.createElement(Comp))
    );
  } catch (err) {
    showError(err);
  }
})();
</script>
</body>
</html>`;
}

export function buildCanvasPreviewFromBlock(code: string, language?: string): string | null {
  const lang = (language ?? '').trim().toLowerCase();
  const trimmed = code.trim();
  if (!trimmed) return null;
  if (lang === 'html' || lang === 'htm') return wrapHtmlSnippet(trimmed);
  if (lang === 'svg') {
    return `<!DOCTYPE html><html lang="pl"><head><meta charset="UTF-8" /><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b101b;padding:24px;box-sizing:border-box;}svg{max-width:100%;max-height:90vh;}</style></head><body>${trimmed}</body></html>`;
  }
  if (lang === 'tsx' || lang === 'jsx') return wrapReactTsxForPreview(trimmed);
  return null;
}

export function extractCanvasHtml(content: string): string | null {
  if (!content) return null;

  const htmlFence = content.match(/```(?:html|htm)\s*\n([\s\S]*?)```/i);
  if (htmlFence && htmlFence[1].trim()) {
    return wrapHtmlSnippet(htmlFence[1]);
  }

  const tsxFence = content.match(/```(?:tsx|jsx)\s*\n([\s\S]*?)```/i);
  if (tsxFence && tsxFence[1].trim()) {
    return wrapReactTsxForPreview(tsxFence[1]);
  }

  const svgFence = content.match(/```svg\s*\n([\s\S]*?)```/i);
  if (svgFence && svgFence[1].trim()) {
    return buildCanvasPreviewFromBlock(svgFence[1], 'svg');
  }

  const rawHtml = content.match(/(<!DOCTYPE html[\s\S]*?<\/html>)/i);
  if (rawHtml && rawHtml[1].trim()) return rawHtml[1].trim();

  return null;
}
