import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { createLiveWindow } = require('../../apps/desktop/liveWindow.cjs');
const { buildTrayMenuTemplate } = require('../../apps/desktop/trayMenu.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ANNOTATIONS_SRC = readFileSync(path.join(__dirname, '../../apps/desktop/overlayAnnotations.js'), 'utf8');

function loadAnnotationsInVm(doc: unknown) {
  const win: Record<string, unknown> = {};
  const ctx = vm.createContext({ window: win, document: doc, setTimeout, clearTimeout, Math, Number, String, Array, Map, Date });
  vm.runInContext(ANNOTATIONS_SRC, ctx);
  return win.nexusOverlayAnnotations as {
    init: (el: unknown) => void;
    render: (ann: Record<string, unknown>, target?: unknown) => unknown;
    clearAll: () => void;
    destroy: () => void;
    _count: () => number;
  };
}

function createFakeBrowserWindow() {
  const instances: Array<{
    options: Record<string, unknown>;
    events: Record<string, Array<(...args: unknown[]) => void>>;
    webContents: {
      on: ReturnType<typeof vi.fn>;
      setWindowOpenHandler: ReturnType<typeof vi.fn>;
      send: ReturnType<typeof vi.fn>;
      isDestroyed: () => boolean;
      _events: Record<string, Array<(...args: unknown[]) => void>>;
      _openHandler: null | (() => { action: string });
    };
    destroyed: boolean;
    minimized: boolean;
    visible: boolean;
    loadFile: ReturnType<typeof vi.fn>;
    show: ReturnType<typeof vi.fn>;
    focus: ReturnType<typeof vi.fn>;
    restore: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    isDestroyed: () => boolean;
    isMinimized: () => boolean;
    isVisible: () => boolean;
    on: (ev: string, fn: (...args: unknown[]) => void) => void;
    once: (ev: string, fn: (...args: unknown[]) => void) => void;
  }> = [];

  class FakeBrowserWindow {
    options: Record<string, unknown>;
    events: Record<string, Array<(...args: unknown[]) => void>> = {};
    destroyed = false;
    minimized = false;
    visible = true;
    webContents: {
      on: ReturnType<typeof vi.fn>;
      setWindowOpenHandler: ReturnType<typeof vi.fn>;
      send: ReturnType<typeof vi.fn>;
      isDestroyed: () => boolean;
      _events: Record<string, Array<(...args: unknown[]) => void>>;
      _openHandler: null | (() => { action: string });
    };
    loadFile = vi.fn();
    show = vi.fn(() => { this.visible = true; });
    focus = vi.fn();
    restore = vi.fn(() => { this.minimized = false; });
    close = vi.fn(() => {
      this.destroyed = true;
      for (const fn of this.events.closed ?? []) fn();
    });

    constructor(options: Record<string, unknown>) {
      this.options = options;
      const wcEvents: Record<string, Array<(...args: unknown[]) => void>> = {};
      this.webContents = {
        _events: wcEvents,
        _openHandler: null,
        on: vi.fn((ev: string, fn: (...args: unknown[]) => void) => {
          (wcEvents[ev] ??= []).push(fn);
        }),
        setWindowOpenHandler: vi.fn((fn: () => { action: string }) => {
          this.webContents._openHandler = fn;
        }),
        send: vi.fn(),
        isDestroyed: () => this.destroyed,
      };
      instances.push(this);
    }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return this.minimized; }
    isVisible() { return this.visible; }
    on(ev: string, fn: (...args: unknown[]) => void) { (this.events[ev] ??= []).push(fn); }
    once(ev: string, fn: (...args: unknown[]) => void) { (this.events[ev] ??= []).push(fn); }
  }

  return { FakeBrowserWindow, instances };
}

function createFakeDom() {
  const children: FakeEl[] = [];
  interface FakeEl {
    tag: string;
    className: string;
    textContent: string;
    style: Record<string, string>;
    attrs: Record<string, string>;
    children: FakeEl[];
    parentNode: { removeChild: (el: FakeEl) => void } | null;
    setAttribute: (k: string, v: string) => void;
    appendChild: (el: FakeEl) => void;
    remove: () => void;
  }

  const makeEl = (tag: string): FakeEl => {
    const el: FakeEl = {
      tag,
      className: '',
      textContent: '',
      style: { setProperty: (k: string, v: string) => { el.style[k] = v; } } as unknown as Record<string, string>,
      attrs: {},
      children: [],
      parentNode: null,
      setAttribute(k, v) { el.attrs[k] = v; },
      appendChild(child) {
        child.parentNode = {
          removeChild(c) {
            const idx = el.children.indexOf(c);
            if (idx >= 0) el.children.splice(idx, 1);
          },
        };
        el.children.push(child);
      },
      remove() {
        el.parentNode?.removeChild(el);
      },
    };
    return el;
  };

  const root = {
    children,
    _innerHTML: '',
    set innerHTML(val: string) {
      root._innerHTML = val;
      if (val === '') children.length = 0;
    },
    get innerHTML() { return root._innerHTML; },
    appendChild(child: FakeEl) {
      child.parentNode = {
        removeChild(c) {
          const idx = children.indexOf(c);
          if (idx >= 0) children.splice(idx, 1);
        },
      };
      children.push(child);
    },
  };

  return {
    root,
    doc: {
      getElementById: (id: string) => (id === 'annotations-layer' ? root : null),
      createElement: makeEl,
    },
  };
}

describe('liveWindow.cjs', () => {
  it('enforces single-instance open/restore and strict webPreferences security', () => {
    const { FakeBrowserWindow, instances } = createFakeBrowserWindow();
    const onClosed = vi.fn();
    const screen = { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) };
    const ctrl = createLiveWindow({ BrowserWindow: FakeBrowserWindow, screen, onClosed });

    const first = ctrl.openOrRestore();
    expect(instances).toHaveLength(1);
    const prefs = first.options.webPreferences as Record<string, unknown>;
    expect(prefs.contextIsolation).toBe(true);
    expect(prefs.nodeIntegration).toBe(false);
    expect(prefs.sandbox).toBe(true);

    const preventDefault = vi.fn();
    first.webContents._events['will-navigate']?.[0]?.({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(first.webContents._openHandler?.()).toEqual({ action: 'deny' });

    first.minimized = true;
    const second = ctrl.openOrRestore();
    expect(second).toBe(first);
    expect(instances).toHaveLength(1);
    expect(first.restore).toHaveBeenCalledTimes(1);
    expect(first.focus).toHaveBeenCalledTimes(1);

    expect(ctrl.send('live:event', { type: 'ping' })).toBe(true);
    expect(first.webContents.send).toHaveBeenCalledWith('live:event', { type: 'ping' });

    ctrl.close();
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(ctrl.getWindow()).toBeNull();
    expect(ctrl.isVisible()).toBe(false);
  });
});

describe('trayMenu.cjs', () => {
  it('includes both NEXUS LIVE and Quick Task entries with working handlers', () => {
    const onOpenLive = vi.fn();
    const onOpenQuickTask = vi.fn();
    const onToggleDock = vi.fn();
    const onOpenNexus = vi.fn();
    const onQuit = vi.fn();

    const template = buildTrayMenuTemplate({
      isDockVisible: true,
      onOpenLive,
      onOpenQuickTask,
      onToggleDock,
      onOpenNexus,
      onQuit,
    });

    const liveItem = template.find((item: { label?: string }) => item.label?.includes('NEXUS LIVE'));
    const quickItem = template.find((item: { label?: string }) => item.label?.includes('Quick Task'));
    expect(liveItem).toBeDefined();
    expect(quickItem).toBeDefined();

    liveItem.click();
    quickItem.click();
    expect(onOpenLive).toHaveBeenCalledTimes(1);
    expect(onOpenQuickTask).toHaveBeenCalledTimes(1);
  });
});

describe('overlayAnnotations.js', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders box, arrow, label, pulse, auto-expires by TTL, and clears all', () => {
    const { root, doc } = createFakeDom();
    const annotations = loadAnnotationsInVm(doc);
    annotations.init(root);

    annotations.render({ id: 'b1', kind: 'box', x: 10, y: 20, width: 100, height: 50, label: 'Btn', ttlMs: 1000 });
    annotations.render({ id: 'a1', kind: 'arrow', x: 0, y: 0, toX: 100, toY: 0, ttlMs: 5000 });
    annotations.render({ id: 'l1', kind: 'label', x: 30, y: 40, label: 'Info', ttlMs: 5000 });
    annotations.render({ id: 'p1', kind: 'pulse', x: 50, y: 60, ttlMs: 5000 });

    expect(root.children).toHaveLength(4);
    expect(root.children[0].style.pointerEvents).toBe('none');

    vi.advanceTimersByTime(1000);
    expect(root.children).toHaveLength(3);
    expect(annotations._count()).toBe(3);

    annotations.clearAll();
    expect(root.children).toHaveLength(0);
    expect(annotations._count()).toBe(0);
    annotations.destroy();
  });
});
