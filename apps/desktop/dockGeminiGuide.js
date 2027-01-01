(function () {
  function fmtTimer(startedAt) {
    if (!startedAt) return '';
    const sec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    const m = Math.floor(sec / 60);
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function renderGeminiGuide(guide, opts) {
    if (!guide || opts?.dismissed) return '';
    const esc = opts.escapeHtml;
    const isWorking = guide.state === 'working';
    const isDone = guide.state === 'done';
    const isErr = guide.state === 'error';
    const tone = isDone ? 'is-done' : isErr ? 'is-error' : isWorking ? 'is-working' : 'is-waiting';
    const badge = isWorking
      ? `<span class="nx-gg-spinner" aria-hidden="true"></span><span>${esc(fmtTimer(guide.startedAt))}</span>`
      : isDone ? '✓ Gotowe' : isErr ? '⚠ Błąd' : `Krok ${guide.step}`;
    const btn1 = guide.actionLabel && guide.actionType
      ? `<button type="button" class="nx-gg-btn is-primary" data-gg-action="${esc(guide.actionType)}" data-gg-project="${esc(guide.projectId || '')}">${esc(guide.actionLabel)}</button>`
      : '';
    const btn2 = guide.secondaryActionLabel && guide.secondaryActionType
      ? `<button type="button" class="nx-gg-btn" data-gg-action="${esc(guide.secondaryActionType)}" data-gg-project="${esc(guide.projectId || '')}">${esc(guide.secondaryActionLabel)}</button>`
      : '';
    const feedback = opts.feedback
      ? `<span class="nx-gg-feedback">${esc(opts.feedback)}</span>`
      : '';

    return `
      <div id="gemini-guide-bar" class="nx-gg-bar ${tone}" role="status" aria-live="polite">
        <div class="nx-gg-head">
          <span class="nx-gg-title">${esc(guide.title || 'Gemini Pro Web')}</span>
          <span class="nx-gg-right">
            <span class="nx-gg-badge">${badge}</span>
            <button type="button" class="nx-gg-close" data-gg-action="dismiss" title="Zwiń przewodnik" aria-label="Zwiń przewodnik">×</button>
          </span>
        </div>
        <div class="nx-gg-text">${esc(guide.instruction || '')}</div>
        ${(btn1 || btn2 || feedback) ? `<div class="nx-gg-actions">${btn1}${btn2}${feedback}</div>` : ''}
      </div>`;
  }

  function injectStyles() {
    if (document.getElementById('nx-gg-styles')) return;
    const style = document.createElement('style');
    style.id = 'nx-gg-styles';
    style.textContent = `
      .nx-gg-bar{margin:6px auto 0;width:360px;max-width:calc(100% - 12px);border-radius:14px;padding:9px 11px;
        background:rgba(10,16,30,0.94);border:1px solid rgba(96,165,250,0.55);color:#f8fafc;
        box-shadow:0 10px 28px rgba(0,0,0,0.48);backdrop-filter:blur(14px);
        font:500 12px/1.35 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;pointer-events:auto;}
      .nx-gg-bar.is-done{border-color:rgba(52,211,153,0.7);background:rgba(6,32,26,0.94);}
      .nx-gg-bar.is-error{border-color:rgba(251,113,133,0.7);background:rgba(38,10,18,0.94);}
      .nx-gg-bar.is-waiting{border-color:rgba(96,165,250,0.85);background:rgba(11,22,48,0.95);}
      .nx-gg-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;}
      .nx-gg-title{font-weight:700;font-size:12px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .nx-gg-right{display:flex;align-items:center;gap:6px;flex-shrink:0;}
      .nx-gg-badge{display:inline-flex;align-items:center;gap:5px;border-radius:999px;padding:2px 7px;
        background:rgba(59,130,246,0.28);color:#dbeafe;font-size:10.5px;font-weight:700;}
      .nx-gg-bar.is-done .nx-gg-badge{background:rgba(16,185,129,0.28);color:#d1fae5;}
      .nx-gg-bar.is-error .nx-gg-badge{background:rgba(244,63,94,0.28);color:#ffe4e6;}
      .nx-gg-spinner{width:10px;height:10px;border-radius:50%;border:2px solid rgba(255,255,255,0.3);
        border-top-color:#60a5fa;animation:nxGgSpin .75s linear infinite;}
      @keyframes nxGgSpin{to{transform:rotate(360deg);}}
      .nx-gg-close{border:0;background:transparent;color:#cbd5e1;font-size:15px;line-height:1;padding:0 3px;cursor:pointer;}
      .nx-gg-close:hover{color:#fff;}
      .nx-gg-text{font-size:11.5px;color:#e2e8f0;line-height:1.35;}
      .nx-gg-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px;}
      .nx-gg-btn{border:1px solid rgba(255,255,255,0.24);border-radius:9px;padding:5px 10px;
        background:rgba(30,41,59,0.95);color:#fff;font-size:11px;font-weight:700;cursor:pointer;}
      .nx-gg-btn:hover{background:rgba(51,65,85,0.98);}
      .nx-gg-btn.is-primary{border-color:#60a5fa;background:#2563eb;}
      .nx-gg-btn.is-primary:hover{background:#3b82f6;}
      .nx-gg-feedback{font-size:10.5px;font-weight:600;color:#6ee7b7;}
    `;
    document.head.appendChild(style);
  }

  injectStyles();
  window.nexusDockGeminiGuide = { renderGeminiGuide, fmtTimer };
})();
