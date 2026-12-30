import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { createLiveWindow } = require('../../apps/desktop/liveWindow.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_SRC = readFileSync(path.join(__dirname, '../../apps/desktop/skydiveState.js'), 'utf8');
const MASCOT_SRC = readFileSync(path.join(__dirname, '../../apps/desktop/skydiveMascot.js'), 'utf8');
const DESKTOP_CTRL_SRC = readFileSync(path.join(__dirname, '../../apps/desktop/desktopControlUi.js'), 'utf8');
const WS_CLIENT_SRC = readFileSync(path.join(__dirname, '../../apps/desktop/skydiveWsClient.js'), 'utf8');

function loadSkydiveModules() {
  const win: Record<string, unknown> = {};
  const ctx = vm.createContext({ window: win, Math, Number, String, Array, Date, Object, Boolean, setTimeout, clearTimeout });
  vm.runInContext(STATE_SRC, ctx);
  vm.runInContext(MASCOT_SRC, ctx);
  vm.runInContext(DESKTOP_CTRL_SRC, ctx);
  return {
    skydive: win.nexusSkydiveState as {
      MAX_VISIBLE_CARDS: number;
      STATUS_LABELS: Record<string, string>;
      computeAudioLevel: (samples: Float32Array | number[]) => number;
      createSkydiveStore: (opts?: { maxCards?: number }) => {
        applySnapshot: (s: Record<string, unknown>) => Record<string, unknown>;
        applyEvent: (e: Record<string, unknown>) => Record<string, unknown>;
        setMicState: (on: boolean, level?: number) => Record<string, unknown>;
        setAudioLevel: (level: number) => Record<string, unknown>;
        getState: () => {
          mode: string;
          label: string;
          audioLevel: number;
          emergencyStopped: boolean;
          cards: Array<{ id: string; role: string; text: string; streaming: boolean; kind: string }>;
        };
      };
    },
    mascot: win.nexusSkydiveMascot as { renderMascotHtml: () => string; ASSET_PATHS: { idle: string; active: string } },
    desktopCtrl: win.nexusDesktopControlUi as { renderDesktopControlToggle: (c?: Record<string, unknown>) => string },
  };
}

describe('skydiveState.js', () => {
  it('maps real backend lifecycle events to Polish pill labels and modes', () => {
    const { skydive } = loadSkydiveModules();
    const store = skydive.createSkydiveStore({ maxCards: 6 });

    expect(store.getState().mode).toBe('IDLE');
    expect(store.getState().label).toBe('Gotowy');

    store.applyEvent({ type: 'session.snapshot', snapshot: { state: 'ACTIVE', voiceStatus: 'listening', visionStatus: 'ready' } });
    expect(store.getState().mode).toBe('LISTENING');
    expect(store.getState().label).toBe('Słucham');

    store.applyEvent({ type: 'transcript', entry: { role: 'user', source: 'voice', text: 'Sprawdź pocztę' } });
    expect(store.getState().mode).toBe('THINKING');
    expect(store.getState().label).toBe('Myślę…');

    store.applyEvent({ type: 'assistant.delta', text: 'Już ' });
    expect(store.getState().mode).toBe('SPEAKING');
    expect(store.getState().label).toBe('Mówię');

    store.applyEvent({ type: 'assistant.delta', text: 'sprawdzam.' });
    let cards = store.getState().cards;
    expect(cards).toHaveLength(2);
    expect(cards[1].text).toBe('Już sprawdzam.');
    expect(cards[1].streaming).toBe(true);

    store.applyEvent({ type: 'assistant.done', provider: 'gemini', modelId: 'gemini-2.5-flash', estimatedSpendUsd: 0 });
    cards = store.getState().cards;
    expect(cards[1].streaming).toBe(false);
    expect(store.getState().mode).toBe('LISTENING');

    store.applyEvent({ type: 'vision.frame', activeWindow: 'Chrome', skipped: false });
    expect(store.getState().mode).toBe('OBSERVING');
    expect(store.getState().label).toBe('Obserwuję');

    store.applyEvent({ type: 'task.tool_started', payload: { summary: 'Kliknięcie przycisku' } });
    expect(store.getState().mode).toBe('EXECUTING');
    expect(store.getState().label).toBe('Wykonuję');

    store.applyEvent({ type: 'task.tool_completed', payload: { summary: 'OK' } });
    expect(store.getState().mode).toBe('OBSERVING');

    store.applyEvent({ type: 'computer.emergency_stop', payload: { active: true, reason: 'STOP AI' } });
    expect(store.getState().mode).toBe('PAUSED');
    expect(store.getState().label).toBe('Wstrzymano');

    // Emergency Stop stays supreme until explicitly cleared
    store.applyEvent({ type: 'session.snapshot', snapshot: { state: 'ENDED' } });
    expect(store.getState().mode).toBe('PAUSED');

    store.applyEvent({ type: 'computer.emergency_stop', payload: { active: false } });
    expect(store.getState().mode).toBe('IDLE');
    expect(store.getState().label).toBe('Gotowy');
  });

  it('supports replace deltas and enforces max visible card history', () => {
    const { skydive } = loadSkydiveModules();
    const store = skydive.createSkydiveStore({ maxCards: 3 });

    store.applyEvent({ type: 'assistant.delta', text: 'pierwsza próba' });
    store.applyEvent({ type: 'assistant.delta', text: 'poprawiona treść', replace: true });
    expect(store.getState().cards).toHaveLength(1);
    expect(store.getState().cards[0].text).toBe('poprawiona treść');
    store.applyEvent({ type: 'assistant.done' });

    store.applyEvent({ type: 'transcript', entry: { role: 'user', text: '2' } });
    store.applyEvent({ type: 'transcript', entry: { role: 'assistant', text: '3' } });
    store.applyEvent({ type: 'transcript', entry: { role: 'user', text: '4' } });
    const cards = store.getState().cards;
    expect(cards).toHaveLength(3);
    expect(cards.map((c) => c.text)).toEqual(['2', '3', '4']);
  });

  it('computes real RMS audio level without fake idle activity', () => {
    const { skydive } = loadSkydiveModules();
    expect(skydive.computeAudioLevel([])).toBe(0);
    expect(skydive.computeAudioLevel([0, 0, 0, 0])).toBe(0);
    const loud = skydive.computeAudioLevel([0.5, -0.5, 0.5, -0.5]);
    expect(loud).toBeGreaterThan(0.9);
    expect(loud).toBeLessThanOrEqual(1);
  });
});

describe('skydiveMascot.js', () => {
  it('renders soft blue multi-petal SVG with inner highlight, white center symbol, and GIF asset slots', () => {
    const { mascot } = loadSkydiveModules();
    const html = mascot.renderMascotHtml();
    expect(html).toContain('sk-body-grad');
    expect(html).toContain('sk-inner-light');
    expect(html).toContain('sk-mascot-symbol');
    expect(html).toContain('#ffffff');
    expect(mascot.ASSET_PATHS.idle).toBe('assets/skydive/skydive-idle.gif');
    expect(mascot.ASSET_PATHS.active).toBe('assets/skydive/skydive-active.gif');
  });
});

describe('desktopControlUi.js', () => {
  it('hides GUI label in idle cooperative mode while preserving ODZYSKAJ, USER, and PAUSED', () => {
    const { desktopCtrl } = loadSkydiveModules();
    expect(desktopCtrl.renderDesktopControlToggle({ settings: { desktopControlMode: 'cooperative' }, lease: { owner: 'NONE' } })).toBe('');
    expect(desktopCtrl.renderDesktopControlToggle({ lease: { owner: 'AI' } })).toContain('ODZYSKAJ');
    expect(desktopCtrl.renderDesktopControlToggle({ lease: { owner: 'USER' } })).toContain('PAUSED');
    expect(desktopCtrl.renderDesktopControlToggle({ lease: { owner: 'PAUSED' } })).toContain('PAUSED');
  });
});

describe('skydiveWsClient.js', () => {
  it('tracks ws_connected, ipc_fallback, pause, and dispose without duplicate sockets', async () => {
    const sockets: FakeSocket[] = [];
    class FakeSocket {
      readyState = 0;
      sent: string[] = [];
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      closed = false;
      constructor(public url: string) { sockets.push(this); }
      send(data: string) { this.sent.push(data); }
      close() { this.closed = true; this.readyState = 3; this.onclose?.(); }
    }
    const win: Record<string, unknown> = {};
    const ctx = vm.createContext({ window: win, WebSocket: FakeSocket, JSON, Math, setTimeout, clearTimeout });
    vm.runInContext(WS_CLIENT_SRC, ctx);
    const wsApi = win.nexusSkydiveWs as {
      createSkydiveWsClient: (opts: {
        getWsInfo: () => Promise<{ url: string }>;
        onEvent: (e: unknown) => void;
        onStatus: (s: string) => void;
      }) => {
        connect: () => Promise<void>; send: (p: unknown) => boolean; pause: () => void; dispose: () => void; getStatus: () => string;
      };
    };
    const statuses: string[] = [];
    const client = wsApi.createSkydiveWsClient({
      getWsInfo: async () => ({ url: 'ws://127.0.0.1:8787/api/live/ws?token=abc' }),
      onEvent: () => {},
      onStatus: (s) => statuses.push(s),
    });
    await client.connect();
    await client.connect(); // must not spawn duplicate parallel socket
    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).toContain('?token=abc');
    sockets[0].readyState = 1;
    sockets[0].onopen?.();
    expect(client.getStatus()).toBe('ws_connected');
    expect(client.send({ type: 'barge_in' })).toBe(true);
    expect(sockets[0].sent).toHaveLength(1);
    sockets[0].onerror?.();
    expect(client.getStatus()).toBe('ipc_fallback');
    client.pause();
    expect(client.getStatus()).toBe('disconnected');
    expect(sockets[0].closed).toBe(true);
    client.dispose();
    expect(statuses).toContain('ws_connected');
    expect(statuses).toContain('ipc_fallback');
    expect(statuses).toContain('disconnected');
  });
});

describe('backendClient.cjs token path', () => {
  it('resolves repo-root .nexus-companion.token into WS info URL', () => {
    const { BackendClient } = require('../../apps/desktop/backendClient.cjs');
    const backendSrc = readFileSync(path.join(__dirname, '../../apps/desktop/backendClient.cjs'), 'utf8');
    expect(backendSrc).toContain("path.resolve(__dirname, '..', '..', '.nexus-companion.token')");
    const nodeOs = require('node:os');
    const nodeFs = require('node:fs');
    const tmpTok = path.join(nodeOs.tmpdir(), `nexus-skydive-tok-${Date.now()}.token`);
    nodeFs.writeFileSync(tmpTok, 'test-ws-token', 'utf8');
    try {
      const c = new BackendClient({ tokenPath: tmpTok });
      const info = c.getLiveWsInfo();
      expect(info.url).toContain('ws://127.0.0.1:8787/api/live/ws');
      expect(info.connected).toBe(true);
      expect(info.url).toContain('?token=');
    } finally {
      nodeFs.rmSync(tmpTok, { force: true });
    }
  });
});

describe('liveWindow.cjs floating SKYDIVE behavior', () => {
  it('creates transparent frameless always-on-top window, supports showInactive and click-through', () => {
    let created: {
      options: Record<string, unknown>;
      setIgnoreMouseEvents: ReturnType<typeof vi.fn>;
      setAlwaysOnTop: ReturnType<typeof vi.fn>;
      setVisibleOnAllWorkspaces: ReturnType<typeof vi.fn>;
      showInactive: ReturnType<typeof vi.fn>;
      focus: ReturnType<typeof vi.fn>;
      hide: ReturnType<typeof vi.fn>;
      setBounds: ReturnType<typeof vi.fn>;
      webContents: { on: ReturnType<typeof vi.fn>; setWindowOpenHandler: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn>; isDestroyed: () => boolean };
    } | null = null;

    class FakeWin {
      options: Record<string, unknown>;
      setIgnoreMouseEvents = vi.fn();
      setAlwaysOnTop = vi.fn();
      setVisibleOnAllWorkspaces = vi.fn();
      showInactive = vi.fn();
      show = vi.fn();
      focus = vi.fn();
      hide = vi.fn();
      restore = vi.fn();
      setBounds = vi.fn();
      getBounds = () => ({ x: 100, y: 80, width: 356, height: 560 });
      loadFile = vi.fn();
      isDestroyed = () => false;
      isMinimized = () => false;
      isVisible = () => true;
      on = vi.fn();
      once = vi.fn();
      webContents = { on: vi.fn(), setWindowOpenHandler: vi.fn(), send: vi.fn(), isDestroyed: () => false };
      constructor(opts: Record<string, unknown>) {
        this.options = opts;
        created = this;
      }
    }

    const screen = { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) };
    const ctrl = createLiveWindow({ BrowserWindow: FakeWin, screen });
    ctrl.openOrRestore({ focus: false, anchor: { x: 850, y: 12, width: 220, height: 44 } });

    expect(created).not.toBeNull();
    expect(created!.options.frame).toBe(false);
    expect(created!.options.transparent).toBe(true);
    expect(created!.options.alwaysOnTop).toBe(true);
    expect(created!.options.skipTaskbar).toBe(true);
    expect(created!.options.width).toBe(332);
    expect(created!.options.height).toBe(176);
    // Centered exactly on the Dock anchor position
    expect(created!.options.x).toBe(Math.round(850 + 110 - 332 / 2));
    expect(created!.options.y).toBe(12);

    ctrl.openOrRestore({ focus: false });
    expect(created!.showInactive).toHaveBeenCalledTimes(1);
    expect(created!.focus).not.toHaveBeenCalled();

    ctrl.setInteractive(false);
    expect(created!.setIgnoreMouseEvents).toHaveBeenCalledWith(true, { forward: true });
    ctrl.setInteractive(true);
    expect(created!.setIgnoreMouseEvents).toHaveBeenCalledWith(false);

    expect(ctrl.setHeight(420)).toBe(true);
    expect(created!.setBounds).toHaveBeenCalledWith({ x: 794, y: 12, width: 332, height: 420 }, false);

    expect(ctrl.resyncDisplay()).toBe(true);

    expect(ctrl.hide()).toBe(true);
    expect(created!.hide).toHaveBeenCalledTimes(1);
  });
});
