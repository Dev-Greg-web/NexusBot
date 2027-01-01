'use strict';

const DEFAULT_SETTINGS = {
  dockVisible: true, dockPinned: true, autoHide: false, minimizeToTray: true,
  notificationsEnabled: true, notifyOnCompleted: true, notifyOnFailed: true, notifyOnCancelled: true,
  soundEnabled: true, soundVolume: 0.55, completionSound: 'nexus-chime', failureSound: 'soft-alert',
  animationsEnabled: true, startWithWindows: false, autoReconnect: true,
  scale: 1.0, mascotScale: 1.0, opacity: 0.94, glowIntensity: 1.0, showClockInIdle: true, alwaysOnTop: true,
  overlayEnabled: true, overlayBorderEnabled: true, overlayCursorEnabled: true, overlayClickEffectsEnabled: true,
  overlayStatusPanelEnabled: true, overlayTrailIntensity: 0.6, overlayOpacity: 0.92,
};

const PROGRESS_EVENTS = new Set([
  'task.phase', 'task.progress', 'task.tool_started', 'task.tool_completed', 'task.tool_failed',
  'browser.auth_required', 'browser.auth_resumed',
  'desktop.control_acquired', 'desktop.control_reclaimed', 'desktop.control_released',
]);

function createBackendEventHandler(deps) {
  const {
    state, overlay, humanMonitor, liveWindow, activeAgentTransitions,
    applyWindowSettings, pushState, playSound, showTaskNotification, notifyAgentCompleted, scheduleRefreshSnapshot,
  } = deps;

  return function handleBackendEvent(evt) {
    const p = evt.payload || {};
    if (evt.type === 'computer.control.requested' && p.request) { overlay.handleControlRequest(p.request); return; }
    if (evt.type === 'computer.control.decision') { overlay.handleControlDecision(p); return; }
    if (evt.type === 'computer.ai_mouse') {
      if (state.desktopControl?.lease) state.desktopControl.lease.aiMouseActive = Boolean(p.active);
      humanMonitor.setAiMouseActive?.(Boolean(p.active));
      return;
    }
    if (evt.type === 'computer.status' && p.status) {
      state.desktopControl = { settings: p.status.settings, lease: p.status.desktopControl };
      overlay.syncFromStatus(p.status); humanMonitor.sync(); pushState();
      return;
    }
    if (PROGRESS_EVENTS.has(evt.type)) {
      overlay.handleProgressEvent(evt);
      if (evt.type === 'task.tool_started' || evt.type === 'task.tool_completed' || evt.type === 'task.tool_failed') liveWindow.send('live:event', evt);
      if (evt.type.startsWith('desktop.control_')) humanMonitor.sync();
    }
    if (evt.type === 'companion.settings.updated' && p.settings) {
      state.settings = { ...DEFAULT_SETTINGS, ...p.settings };
      applyWindowSettings(); overlay.pushSettings(); pushState();
      return;
    }
    if (evt.type === 'live.annotation' && p.annotation) { overlay.sendAnnotation?.(p.annotation); liveWindow.send('live:event', evt); return; }
    if (evt.type === 'live.annotations_clear') { overlay.clearAnnotations?.(); liveWindow.send('live:event', evt); return; }
    if (evt.type === 'gemini_workflow_guide') { state.geminiGuide = p.type ? p : { ...p, type: 'gemini_workflow_guide' }; pushState(); return; }
    if (evt.type?.startsWith('live.')) { liveWindow.send('live:event', evt); return; }
    if (evt.type === 'computer.overlay') { overlay.handleOverlayEvent(p); return; }
    if (evt.type === 'computer.emergency_stop') {
      liveWindow.send('live:event', evt);
      if (p.active) overlay.handleOverlayEvent({ action: 'emergency_stop', state: 'STOPPED', windowLabel: p.reason || 'Emergency Stop active', hasCoords: false, status: 'blocked', timestamp: Date.now() });
      else { overlay.setEmergencyStopped(false); overlay.handleOverlayEvent({ action: 'session_stopped', state: 'IDLE', hasCoords: false, status: 'verified', timestamp: Date.now() }); }
    }
    const task = p.task || {};
    const agentId = evt.agentId || task.agentId;
    const taskId = evt.taskId || task.id || '';
    const agentName = state.snapshot.agents.find((a) => a.agentId === agentId)?.name || task.agentId || 'NEXUS Agent';
    const taskTitle = typeof task.prompt === 'string' ? task.prompt.slice(0, 80) : 'Background task';

    if (evt.type === 'agent.working' || evt.type === 'agent.thinking' || evt.type === 'task.started') {
      if (agentId) activeAgentTransitions.add(agentId);
    } else if (evt.type === 'agent.completed' || evt.type === 'agent.failed') {
      if (!agentId || activeAgentTransitions.has(agentId)) {
        if (agentId) activeAgentTransitions.delete(agentId);
        if (evt.type === 'agent.failed') playSound('failed');
        else notifyAgentCompleted({ agentId, agentName, taskId, summary: p.step || '' });
      }
    } else if (evt.type === 'task.completed') {
      if (task.agentId) activeAgentTransitions.delete(task.agentId);
      if (state.settings.notificationsEnabled && state.settings.notifyOnCompleted) showTaskNotification(`✓ ${agentName} completed task`, `${taskTitle}\nID: ${taskId}`, agentId, taskId);
      notifyAgentCompleted({ agentId, agentName, taskId, summary: taskTitle });
    } else if (evt.type === 'task.failed' && state.settings.notificationsEnabled && state.settings.notifyOnFailed) {
      showTaskNotification(`✕ ${agentName} task failed`, `${p.safeErrorMessage || p.error || task.lastError || taskTitle}\nID: ${taskId}`, agentId, taskId);
      if (task.agentId) activeAgentTransitions.delete(task.agentId);
      playSound('failed');
    } else if (evt.type === 'task.cancelled' && state.settings.notificationsEnabled && state.settings.notifyOnCancelled) {
      showTaskNotification(`⊘ ${agentName} task cancelled`, `${taskTitle}\nID: ${taskId}`, agentId, taskId);
    }
    scheduleRefreshSnapshot(350);
  };
}

module.exports = { DEFAULT_SETTINGS, createBackendEventHandler };
