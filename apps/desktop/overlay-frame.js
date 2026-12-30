(function () {
  const border = document.getElementById('screen-border');
  const cursor = document.getElementById('ai-cursor');
  const annotationsLayer = document.getElementById('annotations-layer');
  const annotations = window.nexusOverlayAnnotations;
  if (annotations && annotationsLayer) annotations.init(annotationsLayer);

  let showBorder = true;
  let showCursor = true;
  let active = false;
  let lastFlashNonce = 0;

  const unsubs = [
    window.nexusOverlayFrame.onState((payload) => {
      active = Boolean(payload?.active);
      const isCompleted = payload?.mode === 'completed';
      showBorder = payload?.borderEnabled !== false;
      showCursor = payload?.cursorEnabled !== false && !isCompleted;
      border.classList.toggle('hidden', !active || !showBorder);
      if (active && isCompleted && showBorder) {
        const nonce = Number(payload?.flashNonce || 0);
        if (nonce !== lastFlashNonce || !border.classList.contains('is-completed')) {
          lastFlashNonce = nonce;
          border.classList.remove('is-completed');
          void border.offsetWidth;
          border.classList.add('is-completed');
        }
      } else {
        border.classList.remove('is-completed');
      }
      if (!active || !showCursor) cursor.classList.add('hidden');
    }),
    window.nexusOverlayFrame.onCursor((pos) => {
      if (!active || !showCursor || !pos) {
        cursor.classList.add('hidden');
        return;
      }
      const x = Number(pos.x);
      const y = Number(pos.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      cursor.style.transform = `translate(${Math.round(x - 12)}px, ${Math.round(y - 12)}px)`;
      cursor.classList.remove('hidden');
    }),
    window.nexusOverlayFrame.onAnnotation?.((annotation) => {
      if (annotations) annotations.render(annotation, annotationsLayer);
    }),
    window.nexusOverlayFrame.onClearAnnotations?.(() => {
      if (annotations) annotations.clearAll();
    }),
  ];

  window.addEventListener('beforeunload', () => {
    if (annotations) annotations.destroy();
    for (const u of unsubs) u?.();
  });
})();
