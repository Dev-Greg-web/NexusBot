const fs = require('node:fs');
const path = require('node:path');

const POSITION_FILE = 'dock-position.json';

function createPositionStore(app) {
  let timer = null;
  let cached = null;
  const getPath = () => path.join(app.getPath('userData'), POSITION_FILE);

  return {
    load() {
      try {
        const p = JSON.parse(fs.readFileSync(getPath(), 'utf8'));
        if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) {
          cached = { x: Math.round(p.x), y: Math.round(p.y) };
        }
      } catch { /* no saved position */ }
      return cached;
    },
    get() { return cached; },
    set(pos) {
      cached = pos;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => this.flush(), 150);
    },
    flush() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (!cached) return;
      try { fs.writeFileSync(getPath(), JSON.stringify(cached), 'utf8'); } catch { /* ignore */ }
    },
  };
}

module.exports = { createPositionStore };
