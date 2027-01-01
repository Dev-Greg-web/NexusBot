function registerCompanionIpc({
  ipcMain, app, client, overlay, humanMonitor, liveWindow, completionToast, posStore, clampBounds, getScaledIdle, positionDockWindow,
  applyWindowSettings, openNexusLink, playSound, pushState, getDockWin, state,
}) {
  const assertDockSender = (event) => {
    const win = getDockWin();
    if (!win || win.isDestroyed() || event.sender !== win.webContents) {
      throw new Error('Unauthorized dock IPC sender.');
    }
  };
  const assertOverlaySender = (event) => {
    const win = overlay.getWindow();
    if (!win || win.isDestroyed() || event.sender !== win.webContents) {
      throw new Error('Unauthorized overlay IPC sender.');
    }
  };
  const assertLiveSender = (event) => {
    const win = liveWindow?.getWindow?.();
    if (!win || win.isDestroyed() || event.sender !== win.webContents) {
      throw new Error('Unauthorized live window IPC sender.');
    }
  };

  ipcMain.handle('dock:set-expanded', (e, expanded) => {
    assertDockSender(e);
    state.isExpanded = Boolean(expanded);
    positionDockWindow(getScaledIdle());
    pushState();
    return state.isExpanded;
  });

  ipcMain.handle('dock:set-desktop-control', async (e, mode) => {
    assertDockSender(e);
    if (!['cooperative', 'ai_control', 'user_control'].includes(mode)) throw new Error('Invalid desktop control mode.');
    const res = await client.setDesktopControlMode(mode);
    if (res?.status) state.desktopControl = { settings: res.status.settings, lease: res.status.desktopControl };
    humanMonitor?.sync?.();
    pushState();
    return state.desktopControl;
  });

  ipcMain.handle('dock:reclaim-desktop-control', async (e) => {
    assertDockSender(e);
    const res = await client.reclaimDesktopControl('Agent Dock reclaim control button');
    if (res?.status) state.desktopControl = { settings: res.status.settings, lease: res.status.desktopControl };
    humanMonitor?.sync?.();
    pushState();
    return state.desktopControl;
  });

  ipcMain.handle('overlay:reclaim-control', async (e) => {
    assertOverlaySender(e);
    const res = await client.reclaimDesktopControl('Computer Use overlay reclaim button');
    if (res?.status) state.desktopControl = { settings: res.status.settings, lease: res.status.desktopControl };
    humanMonitor?.sync?.();
    pushState();
    return res;
  });

  ipcMain.handle('overlay:emergency-stop', async (e, reason) => {
    assertOverlaySender(e);
    const res = await client.triggerEmergencyStop(typeof reason === 'string' && reason.trim() ? reason.trim() : 'Computer Use overlay STOP AI button');
    if (res?.status) state.desktopControl = { settings: res.status.settings, lease: res.status.desktopControl };
    humanMonitor?.sync?.();
    pushState();
    return res;
  });

  ipcMain.handle('overlay:decide-control-request', async (e, requestId, decision) => {
    assertOverlaySender(e);
    if (typeof requestId !== 'string' || !['approve', 'later', 'deny'].includes(decision)) throw new Error('Invalid desktop control decision.');
    return client.resolveDesktopControlRequest(requestId, decision);
  });

  ipcMain.handle('overlay:set-height', (e, height) => {
    assertOverlaySender(e);
    const h = Number(height);
    if (Number.isFinite(h)) overlay.setHeight(Math.min(260, Math.max(90, h)));
    return true;
  });

  ipcMain.handle('overlay:hide', (e) => {
    assertOverlaySender(e);
    overlay.hideNow();
    return true;
  });

  ipcMain.handle('dock:set-mode', (e, payload) => {
    assertDockSender(e);
    const idle = getScaledIdle();
    const requestedWidth = Math.ceil(Number(payload?.width) || 0);
    const requestedHeight = Math.ceil(Number(payload?.height) || idle.height);
    state.isExpanded = false;
    positionDockWindow({ width: Math.max(140, requestedWidth || idle.width), height: Math.max(idle.height + 6, requestedHeight) });
    if (payload?.focus) getDockWin()?.focus();
    return true;
  });

  ipcMain.handle('dock:set-position', (e, payload) => {
    assertDockSender(e);
    const dockWin = getDockWin();
    if (!dockWin || dockWin.isDestroyed()) return null;
    const b = dockWin.getBounds();
    const rawX = Number(payload?.x), rawY = Number(payload?.y);
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return { x: b.x, y: b.y };
    const clamped = clampBounds(rawX, rawY, b.width, b.height);
    posStore.set(clamped);
    dockWin.setPosition(clamped.x, clamped.y, false);
    return clamped;
  });

  ipcMain.handle('dock:get-position', (e) => {
    assertDockSender(e);
    const dockWin = getDockWin();
    if (!dockWin || dockWin.isDestroyed()) return posStore.get();
    const b = dockWin.getBounds();
    return { x: b.x, y: b.y };
  });

  ipcMain.handle('dock:open-link', (e, payload) => {
    assertDockSender(e);
    openNexusLink(payload?.agentId, payload?.taskId);
    return true;
  });

  ipcMain.handle('dock:quick-targets', async (e) => {
    assertDockSender(e);
    const data = await client.fetchQuickTargets().catch(() => ({ models: [], agents: [] }));
    const snapAgents = Array.isArray(state.snapshot?.agents) ? state.snapshot.agents : [];
    const byId = new Map(snapAgents.map((a) => [a.agentId, a]));
    for (const a of data.agents || []) {
      const prev = byId.get(a.agentId) || {};
      byId.set(a.agentId, { ...prev, ...a });
    }
    return { agents: Array.from(byId.values()), models: data.models || [] };
  });

  ipcMain.handle('dock:quick-command', async (e, payload) => {
    assertDockSender(e);
    const prompt = typeof payload?.prompt === 'string' ? payload.prompt.trim() : '';
    const botId = typeof payload?.botId === 'string' ? payload.botId.trim() : '';
    const requestId = typeof payload?.requestId === 'string' ? payload.requestId.trim() : `q-${Date.now()}`;
    if (!prompt || !botId) throw new Error('Prompt and botId are required.');
    return client.startQuickChat({
      requestId,
      botId,
      botName: payload?.botName,
      primary: payload?.primary || null,
      mode: payload?.mode,
      prompt,
      onEvent: (event) => {
        const win = getDockWin();
        if (win && !win.isDestroyed()) win.webContents.send('dock:quick-stream', { requestId, event });
      },
    });
  });

  ipcMain.handle('dock:quick-abort', (e, requestId) => {
    assertDockSender(e);
    return typeof requestId === 'string' ? client.abortQuickChat(requestId) : false;
  });

  ipcMain.handle('dock:get-state', (e) => {
    assertDockSender(e);
    return {
      connected: state.connected,
      snapshot: state.snapshot,
      settings: state.settings,
      isExpanded: state.isExpanded,
      skydiveOpen: Boolean(state.skydiveOpen),
      desktopControl: state.desktopControl
        ? { ...state.desktopControl, reclaimHotkeyAvailable: state.reclaimHotkeyAvailable, emergencyHotkeyAvailable: state.emergencyHotkeyAvailable }
        : state.desktopControl,
    };
  });

  ipcMain.handle('dock:save-settings', async (e, patch) => {
    assertDockSender(e);
    const safePatch = patch && typeof patch === 'object' ? patch : {};
    state.settings = { ...state.settings, ...safePatch };
    applyWindowSettings();
    overlay.pushSettings();
    if (typeof safePatch.startWithWindows === 'boolean') app.setLoginItemSettings({ openAtLogin: safePatch.startWithWindows });
    try { state.settings = { ...state.defaultSettings, ...(await client.saveSettings(safePatch)) }; } catch { /* local fallback */ }
    overlay.pushSettings();
    pushState();
    return state.settings;
  });

  ipcMain.handle('dock:hide', (e) => { assertDockSender(e); getDockWin()?.hide(); return true; });
  ipcMain.handle('dock:test-sound', (e, kind) => { assertDockSender(e); playSound(kind === 'failed' ? 'failed' : 'completed'); return true; });

  ipcMain.handle('dock:open-live', async (e) => {
    assertDockSender(e);
    const dockWin = getDockWin();
    const anchor = dockWin && !dockWin.isDestroyed() ? dockWin.getBounds() : null;
    state.skydiveOpen = true;
    liveWindow?.openOrRestore({ focus: false, anchor });
    if (dockWin && !dockWin.isDestroyed()) {
      setTimeout(() => { if (state.skydiveOpen && !dockWin.isDestroyed()) dockWin.hide(); }, 180);
    }
    pushState();
    try { return await client.startLiveSession(); } catch (err) { return { error: err?.message || 'Live start failed.' }; }
  });
  ipcMain.handle('live:get-ws-info', (e) => { assertLiveSender(e); return client.getLiveWsInfo(); });
  ipcMain.handle('live:start-session', (e, cfg) => { assertLiveSender(e); return client.startLiveSession(cfg); });
  ipcMain.handle('live:stop-session', (e, reason) => { assertLiveSender(e); overlay.clearAnnotations?.(); return client.stopLiveSession(reason); });
  ipcMain.handle('live:update-config', (e, patch) => { assertLiveSender(e); return client.updateLiveConfig(patch); });
  ipcMain.handle('live:send-text', (e, text) => { assertLiveSender(e); return client.sendLiveText(text); });
  ipcMain.handle('live:barge-in', (e, reason) => { assertLiveSender(e); return client.liveBargeIn(reason); });
  ipcMain.handle('live:set-consent', (e, granted) => { assertLiveSender(e); return client.setLiveConsent(granted); });
  ipcMain.handle('live:capture-vision', (e, reason) => { assertLiveSender(e); return client.getLiveStatus(reason); });
  ipcMain.handle('live:set-privacy-paused', (e, paused) => { assertLiveSender(e); return client.updateLiveConfig({ visionPrivacyPaused: Boolean(paused) }); });
  ipcMain.handle('live:handoff', (e, payload) => { assertLiveSender(e); return client.handoffLiveTask(payload); });
  ipcMain.handle('live:reclaim-control', async (e, reason) => { assertLiveSender(e); overlay.clearAnnotations?.(); return client.reclaimDesktopControl(reason || 'NEXUS LIVE reclaim'); });
  ipcMain.handle('live:emergency-stop', async (e, reason) => { assertLiveSender(e); overlay.clearAnnotations?.(); return client.triggerEmergencyStop(reason || 'NEXUS LIVE STOP AI'); });
  ipcMain.handle('live:annotate', (e, ann) => { assertLiveSender(e); overlay.sendAnnotation?.(ann); return client.sendLiveAnnotation(ann); });
  ipcMain.handle('live:clear-annotations', (e) => { assertLiveSender(e); overlay.clearAnnotations?.(); return client.clearLiveAnnotations(); });
  ipcMain.handle('live:set-interactive', (e, interactive) => { assertLiveSender(e); liveWindow?.setInteractive?.(Boolean(interactive)); return true; });
  ipcMain.handle('live:set-height', (e, height) => { assertLiveSender(e); return Boolean(liveWindow?.setHeight?.(Number(height))); });
  ipcMain.handle('live:hide', (e) => {
    assertLiveSender(e);
    state.skydiveOpen = false;
    const hidden = Boolean(liveWindow?.hide?.());
    const dockWin = getDockWin();
    if (dockWin && !dockWin.isDestroyed()) {
      dockWin.showInactive?.();
      dockWin.webContents.send('dock:skydive-closed');
    }
    pushState();
    return hidden;
  });
  const assertToastSender = (event) => {
    const win = completionToast?.getWindow?.();
    if (!win || win.isDestroyed() || event.sender !== win.webContents) {
      throw new Error('Unauthorized toast IPC sender.');
    }
  };

  ipcMain.handle('toast:open-agent', (e, payload) => {
    assertToastSender(e);
    completionToast.hideNow();
    openNexusLink(payload?.agentId, payload?.taskId);
    return true;
  });

  ipcMain.handle('toast:open-terminal', (e, payload) => {
    assertToastSender(e);
    completionToast.hideNow();
    const dockWin = getDockWin();
    if (dockWin && !dockWin.isDestroyed()) {
      dockWin.show();
      dockWin.focus();
      dockWin.webContents.send('dock:toggle-quick-task', { open: true, agentId: payload?.agentId });
    }
    return true;
  });

  ipcMain.handle('toast:dismiss', (e) => {
    assertToastSender(e);
    completionToast.hideNow();
    return true;
  });

  ipcMain.handle('toast:set-paused', (e, paused) => {
    assertToastSender(e);
    completionToast.setPaused(Boolean(paused));
    return true;
  });

  ipcMain.handle('dock:gemini-guide-action', async (e, payload) => {
    assertDockSender(e);
    const action = typeof payload?.action === 'string' ? payload.action : '';
    const projectId = typeof payload?.projectId === 'string' ? payload.projectId.trim() : '';
    if (action === 'dismiss') { state.geminiGuide = null; pushState(); return { ok: true }; }
    if (action === 'open_nexus') { openNexusLink(); return { ok: true }; }
    if (action === 'resume_auth' && projectId) {
      await client._req('POST', `/api/motion/gemini-web/${encodeURIComponent(projectId)}/resume-auth`, { reload: true });
      return { ok: true };
    }
    if (action === 'copy_lyria_prompt' && projectId) {
      const data = await client._req('GET', `/api/motion/gemini-web/workflows/${encodeURIComponent(projectId)}`);
      const text = data?.workflow?.musicPrompt;
      if (!text) return { ok: false, error: 'Brak promptu Lyria 3.5 w projekcie.' };
      require('electron').clipboard.writeText(String(text));
      return { ok: true, copied: true };
    }
    return { ok: false, error: 'Nieznana akcja przewodnika.' };
  });
}

module.exports = { registerCompanionIpc };
