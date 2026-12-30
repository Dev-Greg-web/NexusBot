(function () {
  const DEFAULT_TTL_MS = 4000;
  const MIN_TTL_MS = 250;
  const MAX_TTL_MS = 30000;
  const DEFAULT_COLOR = '#38bdf8';

  const items = new Map();
  let containerEl = null;

  function ensureContainer() {
    if (containerEl) return containerEl;
    if (typeof document !== 'undefined') {
      containerEl = document.getElementById('annotations-layer');
    }
    return containerEl;
  }

  function init(el) {
    containerEl = el || ensureContainer();
  }

  function removeItem(id) {
    const entry = items.get(id);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.el && typeof entry.el.remove === 'function') {
      entry.el.remove();
    } else if (entry.el && entry.el.parentNode && typeof entry.el.parentNode.removeChild === 'function') {
      entry.el.parentNode.removeChild(entry.el);
    }
    items.delete(id);
  }

  function clearAll() {
    for (const id of Array.from(items.keys())) {
      removeItem(id);
    }
    const root = ensureContainer();
    if (root) {
      root.innerHTML = '';
    }
  }

  function createEl(tag, className) {
    const el = document.createElement(tag);
    el.className = className;
    if (el.style) el.style.pointerEvents = 'none';
    return el;
  }

  function render(annotation, targetContainer) {
    const root = targetContainer || ensureContainer();
    if (!root || !annotation || typeof annotation !== 'object') return null;
    if (typeof document === 'undefined') return null;

    const kind = annotation.kind;
    if (kind !== 'box' && kind !== 'arrow' && kind !== 'label' && kind !== 'pulse') return null;

    const id = String(annotation.id || `ann-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    removeItem(id);

    const x = Number.isFinite(Number(annotation.x)) ? Math.round(Number(annotation.x)) : 0;
    const y = Number.isFinite(Number(annotation.y)) ? Math.round(Number(annotation.y)) : 0;
    const color = typeof annotation.color === 'string' && annotation.color.trim() ? annotation.color.trim() : DEFAULT_COLOR;
    const rawTtl = Number(annotation.ttlMs);
    const ttlMs = Number.isFinite(rawTtl)
      ? Math.max(MIN_TTL_MS, Math.min(MAX_TTL_MS, Math.round(rawTtl)))
      : DEFAULT_TTL_MS;

    const el = createEl('div', `nx-ann nx-ann-${kind}`);
    el.setAttribute?.('data-ann-id', id);
    el.setAttribute?.('data-ann-kind', kind);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.setProperty?.('--nx-ann-color', color);
    el.style.borderColor = kind === 'box' || kind === 'pulse' ? color : '';

    if (kind === 'box') {
      const w = Math.max(8, Math.round(Number(annotation.width) || 48));
      const h = Math.max(8, Math.round(Number(annotation.height) || 32));
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      if (annotation.label) {
        const tag = createEl('span', 'nx-ann-label');
        tag.textContent = String(annotation.label);
        tag.style.position = 'static';
        el.appendChild(tag);
      }
    } else if (kind === 'pulse') {
      const size = Math.max(16, Math.round(Number(annotation.width) || 36));
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      el.style.marginLeft = `${-Math.round(size / 2)}px`;
      el.style.marginTop = `${-Math.round(size / 2)}px`;
    } else if (kind === 'label') {
      el.textContent = String(annotation.label || '');
      el.style.backgroundColor = color;
    } else if (kind === 'arrow') {
      const toX = Number.isFinite(Number(annotation.toX)) ? Math.round(Number(annotation.toX)) : x + 60;
      const toY = Number.isFinite(Number(annotation.toY)) ? Math.round(Number(annotation.toY)) : y;
      const dx = toX - x;
      const dy = toY - y;
      const len = Math.max(12, Math.round(Math.hypot(dx, dy)));
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      el.style.width = `${len}px`;
      el.style.transform = `rotate(${angle.toFixed(1)}deg)`;
      el.style.backgroundColor = color;
    }

    root.appendChild(el);
    const timer = setTimeout(() => removeItem(id), ttlMs);
    items.set(id, { el, timer });
    return el;
  }

  function destroy() {
    clearAll();
    containerEl = null;
  }

  const api = { init, add: render, render, clearAll, destroy, _count: () => items.size };
  if (typeof window !== 'undefined') window.nexusOverlayAnnotations = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
