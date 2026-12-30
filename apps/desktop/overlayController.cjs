const {
  sendWhenReady,
  positionOnDisplay: posOverlay,
  positionFrameOnDisplay: posFrame,
  getDisplayForCursor,
  createOverlayWindow,
  createFrameWindow,
} = require('./overlayWindows.cjs');

const STAGE_TO_PHASE = {
  analyzing_result: 'ANALYZING',
  planning_next_step: 'ANALYZING',
  plan_changed: 'ANALYZING',
  waiting_for_tool: 'EXECUTING',
};

const TASK_PHASE_TO_OVERLAY = {
  QUEUED: 'ANALYZING',
  RUNNING: 'EXECUTING',
  VERIFYING: 'VERIFYING',
  WAITING_FOR_PERMISSION: 'WAITING_HUMAN',
  WAITING_HUMAN: 'WAITING_HUMAN',
  ANALYZING: 'ANALYZING',
  EXECUTING: 'EXECUTING',
};

function createOverlayController({ BrowserWindow, screen, getSettings, getDesktopControl }) {
  let overlayWin = null;
  let frameWin = null;
  let overlayHideTimer = null;
  let overlayEmergencyStopped = false;
  let overlayCancelledSessions = new Set();
  let pendingControlRequest = null;
  let aiFrameActive = false;
  let completionFlashActive = false;
  let completionFlashNonce = 0;
  let completionFlashTimer = null;
  let currentFrameDisplayId = null;
  let progressState = {
    phase: '',
    taskSummary: '',
    currentAction: '',
    lastAction: '',
    nextAction: '',
    stepNumber: 0,
    completedSteps: 0,
  };

  function pickOverlaySettings() {
    const settings = getSettings();
    return {
      overlayEnabled: settings.overlayEnabled !== false,
      overlayBorderEnabled: settings.overlayBorderEnabled !== false,
      overlayCursorEnabled: settings.overlayCursorEnabled !== false,
      overlayClickEffectsEnabled: settings.overlayClickEffectsEnabled !== false,
      overlayStatusPanelEnabled: settings.overlayStatusPanelEnabled !== false,
      overlayTrailIntensity: Math.min(1, Math.max(0, Number.isFinite(Number(settings.overlayTrailIntensity)) ? Number(settings.overlayTrailIntensity) : 0.6)),
      overlayOpacity: Math.min(1, Math.max(0.2, Number.isFinite(Number(settings.overlayOpacity)) ? Number(settings.overlayOpacity) : 0.92)),
    };
  }

  const clearHideTimer = () => { if (overlayHideTimer) { clearTimeout(overlayHideTimer); overlayHideTimer = null; } };
  const positionOnDisplay = (display, h = 148) => posOverlay(overlayWin, display, h);
  const positionFrameOnDisplay = (display) => {
    if (display && display.id !== undefined) currentFrameDisplayId = display.id;
    posFrame(frameWin, display);
  };

  function ensureFrameWindow() {
    if (frameWin && !frameWin.isDestroyed()) return frameWin;
    frameWin = createFrameWindow({ BrowserWindow, screen, onDidFinishLoad: () => pushFrameState() });
    return frameWin;
  }

  function clearCompletionFlashTimer() {
    if (completionFlashTimer) { clearTimeout(completionFlashTimer); completionFlashTimer = null; }
  }

  function pushFrameState() {
    const cfg = pickOverlaySettings();
    const isCompletedOnly = completionFlashActive && !aiFrameActive;
    const shouldShow = (aiFrameActive || completionFlashActive) && cfg.overlayEnabled && !overlayEmergencyStopped;
    if (frameWin && !frameWin.isDestroyed()) {
      sendWhenReady(frameWin, 'overlay-frame:state', {
        active: shouldShow,
        mode: isCompletedOnly ? 'completed' : 'ai',
        flashNonce: completionFlashNonce,
        borderEnabled: cfg.overlayBorderEnabled,
        cursorEnabled: isCompletedOnly ? false : cfg.overlayCursorEnabled,
      });
      if (shouldShow) {
        const activeDisplay = currentFrameDisplayId !== null
          ? (screen.getAllDisplays?.().find((d) => d.id === currentFrameDisplayId) || screen.getPrimaryDisplay())
          : screen.getPrimaryDisplay();
        positionFrameOnDisplay(activeDisplay);
        if (!frameWin.isVisible()) frameWin.showInactive();
      }
      else if (frameWin.isVisible()) frameWin.hide();
    } else if (shouldShow) ensureFrameWindow();
  }

  function triggerCompletionFlash(durationMs = 3600) {
    if (overlayEmergencyStopped || getSettings().overlayEnabled === false) return;
    clearCompletionFlashTimer();
    completionFlashActive = true;
    completionFlashNonce += 1;
    ensureFrameWindow();
    pushFrameState();
    completionFlashTimer = setTimeout(() => {
      completionFlashTimer = null;
      completionFlashActive = false;
      pushFrameState();
    }, durationMs);
    completionFlashTimer.unref?.();
  }

  function updateCursorPosition(x, y) {
    if (!aiFrameActive || !frameWin || frameWin.isDestroyed()) return;
    const display = getDisplayForCursor(screen, x, y);
    if (display && display.id !== currentFrameDisplayId) { currentFrameDisplayId = display.id; positionFrameOnDisplay(display); }
    sendWhenReady(frameWin, 'overlay-frame:cursor', { x: x - display.bounds.x, y: y - display.bounds.y });
  }

  function pushSettings() {
    if (overlayWin && !overlayWin.isDestroyed()) {
      sendWhenReady(overlayWin, 'overlay:settings', pickOverlaySettings());
      if (getSettings().overlayEnabled === false) { sendWhenReady(overlayWin, 'overlay:reset', 'disabled'); overlayWin.hide(); }
    }
    pushFrameState();
  }

  function ensureWindow() {
    if (overlayWin && !overlayWin.isDestroyed()) return overlayWin;
    overlayWin = createOverlayWindow({ BrowserWindow, screen, onDidFinishLoad: () => pushSettings() });
    return overlayWin;
  }

  function scheduleHide(ms) {
    clearHideTimer();
    overlayHideTimer = setTimeout(() => { if (overlayWin && !overlayWin.isDestroyed()) overlayWin.hide(); overlayHideTimer = null; }, ms);
  }

  function resetProgress() {
    progressState = { phase: '', taskSummary: '', currentAction: '', lastAction: '', nextAction: '', stepNumber: 0, completedSteps: 0 };
  }

  function sendProgress() {
    if (overlayWin && !overlayWin.isDestroyed()) sendWhenReady(overlayWin, 'overlay:progress', { ...progressState });
  }

  function handleProgressEvent(evt) {
    const p = evt?.payload || {};
    if (evt.type === 'task.phase') {
      const mapped = TASK_PHASE_TO_OVERLAY[p.phase] || '';
      if (mapped) progressState.phase = mapped;
      sendProgress();
    } else if (evt.type === 'task.progress') {
      const mapped = (p.phase && TASK_PHASE_TO_OVERLAY[p.phase]) || (p.stage && STAGE_TO_PHASE[p.stage]) || '';
      if (mapped) progressState.phase = mapped;
      if (p.currentAction) progressState.currentAction = p.currentAction;
      else if (p.summary) progressState.currentAction = p.summary;
      if (p.lastAction) progressState.lastAction = p.lastAction;
      progressState.nextAction = p.nextAction || '';
      if (typeof p.stepNumber === 'number') progressState.stepNumber = p.stepNumber;
      if (typeof p.completedSteps === 'number') progressState.completedSteps = p.completedSteps;
      sendProgress();
    } else if (evt.type === 'browser.auth_required') {
      progressState.phase = 'WAITING_HUMAN';
      progressState.currentAction = p.reason || 'Oczekiwanie na logowanie użytkownika w przeglądarce';
      if (getSettings().overlayEnabled !== false) {
        const win = ensureWindow();
        if (win && !win.isDestroyed()) { clearHideTimer(); positionOnDisplay(screen.getPrimaryDisplay(), 158); if (!win.isVisible()) win.showInactive(); }
      }
      sendProgress();
    } else if (evt.type === 'browser.auth_resumed') {
      progressState.phase = 'EXECUTING';
      progressState.currentAction = 'Logowanie zakończone — wznawianie zadania';
      sendProgress();
    } else if (evt.type === 'task.tool_started') {
      progressState.phase = 'EXECUTING';
      progressState.currentAction = p.summary || p.toolName || 'Wykonywanie operacji';
      sendProgress();
    } else if (evt.type === 'task.tool_completed') {
      progressState.lastAction = p.summary || p.toolName || 'Operacja ukończona';
      progressState.completedSteps = Math.max(progressState.completedSteps + 1, 1);
      sendProgress();
    } else if (evt.type === 'task.tool_failed') {
      progressState.lastAction = `Błąd: ${p.summary || p.toolName || 'operacja nie powiodła się'}`;
      sendProgress();
    } else if (evt.type === 'desktop.control_acquired') {
      aiFrameActive = true; pushFrameState();
    } else if (evt.type === 'desktop.control_reclaimed' || evt.type === 'desktop.control_released') {
      aiFrameActive = false; pushFrameState();
    }
  }

  function sendAnnotation(annotation) {
    if (!annotation || overlayEmergencyStopped) return;
    if (!frameWin || frameWin.isDestroyed()) ensureFrameWindow();
    if (frameWin && !frameWin.isDestroyed()) {
      if (!frameWin.isVisible()) frameWin.showInactive();
      sendWhenReady(frameWin, 'overlay-frame:annotation', annotation);
    }
  }

  function clearAnnotations() {
    if (frameWin && !frameWin.isDestroyed()) {
      sendWhenReady(frameWin, 'overlay-frame:clear-annotations', {});
    }
  }

  function handleOverlayEvent(evt) {
    if (!evt || getSettings().overlayEnabled === false) return;
    const win = ensureWindow();
    if (!win || win.isDestroyed()) return;
    const isTerminalStop = evt.action === 'emergency_stop' || evt.state === 'STOPPED';
    const isUserControl = evt.action === 'control_reclaimed' || evt.state === 'USER_CONTROL';
    if (evt.action === 'session_started') {
      if (evt.taskSummary) progressState.taskSummary = evt.taskSummary;
      if (evt.operationSummary) progressState.currentAction = evt.operationSummary;
      sendProgress(); return;
    }
    if (isTerminalStop) {
      overlayEmergencyStopped = true; aiFrameActive = false; pendingControlRequest = null;
      clearAnnotations();
      if (evt.sessionId) overlayCancelledSessions.add(evt.sessionId);
      pushFrameState(); positionOnDisplay(screen.getPrimaryDisplay(), 132);
      sendWhenReady(win, 'overlay:event', evt); if (!win.isVisible()) win.showInactive(); scheduleHide(2800); return;
    }
    if (isUserControl) {
      aiFrameActive = false; pendingControlRequest = null; clearAnnotations(); pushFrameState();
      positionOnDisplay(screen.getPrimaryDisplay(), 132);
      sendWhenReady(win, 'overlay:event', evt); if (!win.isVisible()) win.showInactive(); scheduleHide(5000); return;
    }
    if (evt.action === 'session_stopped' || evt.state === 'IDLE') {
      aiFrameActive = false; pendingControlRequest = null; clearAnnotations(); pushFrameState(); resetProgress();
      sendWhenReady(win, 'overlay:event', evt); scheduleHide(260); return;
    }
    if (overlayEmergencyStopped || (evt.sessionId && overlayCancelledSessions.has(evt.sessionId))) return;
    clearHideTimer(); aiFrameActive = true; pushFrameState();
    if (evt.taskSummary) progressState.taskSummary = evt.taskSummary;
    if (evt.operationSummary) progressState.currentAction = evt.operationSummary;
    positionOnDisplay(screen.getPrimaryDisplay(), 158);
    sendWhenReady(win, 'overlay:event', { ...evt, windowLabel: evt.windowLabel ?? getDesktopControl()?.lease?.expectedWindow ?? undefined });
    sendProgress(); if (!win.isVisible()) win.showInactive();
  }

  function handleControlRequest(request) {
    if (!request) return;
    const win = ensureWindow(); if (!win || win.isDestroyed()) return;
    pendingControlRequest = request; clearHideTimer();
    positionOnDisplay(screen.getPrimaryDisplay(), request.deferred ? 136 : 210);
    sendWhenReady(win, 'overlay:control-request', request); if (!win.isVisible()) win.showInactive();
  }

  function handleControlDecision(decision) {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    sendWhenReady(overlayWin, 'overlay:control-decision', decision);
    if (decision?.decision === 'later') return;
    pendingControlRequest = null;
    if (decision?.decision === 'approved') { aiFrameActive = getDesktopControl()?.lease?.owner === 'AI'; pushFrameState(); positionOnDisplay(screen.getPrimaryDisplay(), 158); }
    else { aiFrameActive = false; pushFrameState(); positionOnDisplay(screen.getPrimaryDisplay(), 132); scheduleHide(5000); }
  }

  function syncFromStatus(cuStatus) {
    if (!cuStatus) return;
    overlayEmergencyStopped = Boolean(cuStatus.emergencyStopped);
    if (!overlayEmergencyStopped) overlayCancelledSessions.clear();
    if (cuStatus.currentTaskSummary) progressState.taskSummary = cuStatus.currentTaskSummary;
    const aiOwns = cuStatus.desktopControl?.owner === 'AI' && !overlayEmergencyStopped;
    if (aiOwns !== aiFrameActive) { aiFrameActive = aiOwns; pushFrameState(); }
    if (!cuStatus.desktopControlRequest && pendingControlRequest) { pendingControlRequest = null; if (overlayWin && !overlayWin.isDestroyed()) sendWhenReady(overlayWin, 'overlay:reset', 'cleared'); }
  }

  return {
    ensureWindow, ensureFrameWindow, getWindow: () => overlayWin, getPendingRequest: () => pendingControlRequest,
    pushSettings, positionOnDisplay, updateCursorPosition, sendAnnotation, clearAnnotations, triggerCompletionFlash, handleProgressEvent, handleOverlayEvent,
    handleControlRequest, handleControlDecision, syncFromStatus,
    resyncDisplay: () => { positionOnDisplay(screen.getPrimaryDisplay(), pendingControlRequest ? (pendingControlRequest.deferred ? 136 : 210) : 158); positionFrameOnDisplay(screen.getPrimaryDisplay()); },
    setEmergencyStopped: (val) => { overlayEmergencyStopped = Boolean(val); if (!val) overlayCancelledSessions.clear(); pushFrameState(); },
    setHeight: (h) => positionOnDisplay(screen.getPrimaryDisplay(), h),
    hideNow: () => { clearHideTimer(); if (overlayWin && !overlayWin.isDestroyed()) overlayWin.hide(); },
    destroy: () => { clearHideTimer(); clearCompletionFlashTimer(); completionFlashActive = false; aiFrameActive = false; if (frameWin && !frameWin.isDestroyed()) frameWin.destroy(); frameWin = null; if (overlayWin && !overlayWin.isDestroyed()) overlayWin.destroy(); overlayWin = null; },
  };
}

module.exports = { createOverlayController };
