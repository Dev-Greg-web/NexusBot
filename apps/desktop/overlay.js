(function () {
  const root = document.getElementById('overlay-root');
  const agent = document.getElementById('status-agent');
  const state = document.getElementById('status-state');
  const task = document.getElementById('status-task');
  const activeWindow = document.getElementById('status-window');
  const reclaim = document.getElementById('reclaim-control');
  const stopAi = document.getElementById('stop-ai');
  const closeBtn = document.getElementById('overlay-close');
  const progressPanel = document.getElementById('progress-panel');
  const progressCurrent = document.getElementById('progress-current');
  const progressSteps = document.getElementById('progress-steps');
  const progressLast = document.getElementById('progress-last');
  const progressNextRow = document.getElementById('progress-next-row');
  const progressNext = document.getElementById('progress-next');
  const permission = document.getElementById('permission-request');
  const permissionTitle = document.getElementById('permission-title');
  const permissionOperation = document.getElementById('permission-operation');
  const permissionTaskWindow = document.getElementById('permission-task-window');
  const permissionButtons = [...document.querySelectorAll('.permission-actions button')];
  const reopenRequest = document.getElementById('reopen-request');
  let cfg = { overlayEnabled: true, overlayStatusPanelEnabled: true };
  let hideTimer = null;
  let pendingRequest = null;

  function applySettings(next) {
    cfg = { ...cfg, ...(next || {}) };
    root.style.opacity = String(Math.min(1, Math.max(0.2, Number(cfg.overlayOpacity) || 0.96)));
    if (!pendingRequest && (cfg.overlayEnabled === false || cfg.overlayStatusPanelEnabled === false)) root.classList.add('hidden');
  }

  function resetModalState() {
    pendingRequest = null;
    permission.classList.add('hidden');
    reopenRequest.classList.add('hidden');
    root.classList.remove('waiting-for-permission');
    permissionButtons.forEach((button) => { button.disabled = false; });
  }

  function show(force = false) {
    if (!force && (cfg.overlayEnabled === false || cfg.overlayStatusPanelEnabled === false)) return;
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    root.classList.remove('hidden');
  }

  function hide(delay = 0) {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      root.classList.add('hidden');
      hideTimer = null;
      void window.nexusOverlay.hideWindow?.();
    }, delay);
  }

  const PHASE_LABELS = {
    ANALYZING: 'Analizowanie',
    EXECUTING: 'Wykonywanie',
    VERIFYING: 'Weryfikacja',
    WAITING_HUMAN: 'Oczekiwanie na logowanie',
  };

  function renderProgress(p) {
    if (!p) return;
    if (p.phase && PHASE_LABELS[p.phase]) {
      state.textContent = PHASE_LABELS[p.phase];
    }
    if (p.taskSummary) task.textContent = p.taskSummary;
    progressCurrent.textContent = p.currentAction || '—';
    const step = Number(p.stepNumber) || 0;
    const done = Number(p.completedSteps) || 0;
    progressSteps.textContent = step > 0 || done > 0 ? `Krok ${step || done} · ${done} ukończono` : 'Oczekiwanie na zdarzenia';
    progressLast.textContent = p.lastAction || '—';
    if (p.nextAction) {
      progressNext.textContent = p.nextAction;
      progressNextRow.classList.remove('hidden');
    } else {
      progressNextRow.classList.add('hidden');
    }
    if (!pendingRequest && !root.classList.contains('user-control') && !root.classList.contains('stopped')) {
      progressPanel.classList.remove('hidden');
    }
  }

  function renderControlRequest(request) {
    pendingRequest = request;
    if (!request) return;
    root.classList.add('waiting-for-permission');
    root.classList.remove('user-control', 'stopped');
    progressPanel.classList.add('hidden');
    agent.textContent = request.agentName || 'NEXUS AI';
    state.textContent = request.deferred ? 'ODŁOŻONA' : 'WAITING_FOR_PERMISSION';
    task.textContent = request.deferred ? 'Prośba nadal oczekuje. Nie wykonano akcji GUI.' : request.scope === 'task' ? 'Wymagana jednorazowa zgoda na czas zadania.' : 'Wymagana zgoda przed akcją GUI.';
    activeWindow.textContent = request.windowName ? `Aktywne okno: ${request.windowName}` : 'Aktywne okno: niedostępne';
    permissionTitle.textContent = request.scope === 'task' ? 'NEXUS PROSI O KONTROLĘ NA CZAS ZADANIA' : 'NEXUS PROSI O KONTROLĘ';
    permissionOperation.textContent = request.operationSummary || 'Akcja GUI';
    permissionTaskWindow.textContent = `Zadanie ${request.taskId} · ${request.toolName}`;
    permission.classList.toggle('hidden', Boolean(request.deferred));
    reopenRequest.classList.toggle('hidden', !request.deferred);
    permissionButtons.forEach((button) => { button.disabled = false; });
    reclaim.classList.add('hidden');
    stopAi.classList.remove('hidden');
    void window.nexusOverlay.setHeight?.(request.deferred ? 136 : 210);
    show(true);
  }

  function clearControlRequest(decision) {
    if (!pendingRequest) return;
    if (decision?.requestId && decision.requestId !== pendingRequest.id) return;
    resetModalState();
    if (root.classList.contains('stopped')) {
      reclaim.classList.add('hidden');
      return;
    }
    const approved = decision?.decision === 'approved';
    state.textContent = approved ? 'NEXUS AI CONTROL' : 'USER_CONTROL';
    task.textContent = approved ? 'Kontrola pulpitu przekazana NEXUS.' : 'Nie wykonano akcji GUI. Użytkownik zachowuje kontrolę.';
    reclaim.classList.toggle('hidden', !approved);
    progressPanel.classList.toggle('hidden', !approved);
    if (!approved) hide(5000);
  }

  async function decide(decision) {
    const request = pendingRequest;
    if (!request) return;
    permissionButtons.forEach((button) => { button.disabled = true; });
    try {
      const result = await window.nexusOverlay.decideControlRequest(request.id, decision);
      if (decision === 'later') {
        if (pendingRequest?.id !== request.id) return;
        renderControlRequest({ ...request, deferred: true });
        return;
      }
      clearControlRequest({ requestId: request.id, decision: result?.decision || decision });
    } catch (error) {
      task.textContent = error instanceof Error ? error.message : 'Nie udało się zapisać decyzji.';
      permissionButtons.forEach((button) => { button.disabled = false; });
    }
  }

  function handleEvent(evt) {
    if (!evt) return;
    if (evt.action === 'session_started') return;
    if (evt.action === 'session_stopped' || evt.state === 'IDLE') {
      resetModalState();
      progressPanel.classList.add('hidden');
      root.classList.remove('user-control', 'stopped');
      hide(250);
      return;
    }

    const userControl = evt.action === 'control_reclaimed' || evt.state === 'USER_CONTROL';
    const stopped = evt.action === 'emergency_stop' || evt.state === 'STOPPED';
    if (stopped || userControl) { resetModalState(); progressPanel.classList.add('hidden'); }
    root.classList.toggle('user-control', userControl);
    root.classList.toggle('stopped', stopped);
    agent.textContent = evt.agentName || 'NEXUS AI';
    state.textContent = stopped ? 'STOPPED' : userControl ? 'USER_CONTROL' : 'NEXUS AI CONTROL';
    task.textContent = evt.taskSummary || evt.operationSummary || (stopped ? 'Emergency Stop zatrzymał AI' : 'Zadanie pulpitu');
    activeWindow.textContent = evt.windowLabel ? `Okno: ${evt.windowLabel}` : 'Okno: niedostępne';
    reclaim.classList.toggle('hidden', userControl || stopped);
    stopAi.classList.toggle('hidden', stopped);
    reclaim.disabled = false;
    stopAi.disabled = false;
    if (!userControl && !stopped) progressPanel.classList.remove('hidden');
    show();
    if (userControl || stopped) hide(stopped ? 2800 : 5000);
  }

  reclaim.addEventListener('click', async () => {
    reclaim.disabled = true;
    state.textContent = 'RELEASING';
    task.textContent = 'Blokowanie nowych akcji GUI…';
    try {
      const result = await window.nexusOverlay.reclaimControl();
      const snapshot = result?.status?.desktopControl;
      resetModalState();
      progressPanel.classList.add('hidden');
      root.classList.add('user-control');
      state.textContent = 'USER_CONTROL';
      task.textContent = snapshot?.inFlightMayContinue
        ? 'Nowe akcje zablokowane; przyjęta operacja może się jeszcze zakończyć.'
        : 'Kontrola wróciła do użytkownika.';
      reclaim.classList.add('hidden');
      hide(5000);
    } catch (error) {
      state.textContent = 'NEXUS AI CONTROL';
      task.textContent = error instanceof Error ? error.message : 'Nie udało się odebrać kontroli.';
      reclaim.disabled = false;
    }
  });

  stopAi.addEventListener('click', async () => {
    stopAi.disabled = true;
    try {
      await window.nexusOverlay.emergencyStop?.('Overlay STOP AI button');
      resetModalState();
      progressPanel.classList.add('hidden');
      root.classList.add('stopped');
      state.textContent = 'STOPPED';
      task.textContent = 'Emergency Stop aktywowany.';
      reclaim.classList.add('hidden');
      stopAi.classList.add('hidden');
      hide(2800);
    } catch (error) {
      task.textContent = error instanceof Error ? error.message : 'Nie udało się zatrzymać AI.';
      stopAi.disabled = false;
    }
  });

  closeBtn?.addEventListener('click', () => {
    // Dismiss visual notification ONLY — never reverses Emergency Stop or desktop lock
    hide(0);
  });

  document.getElementById('permission-approve').addEventListener('click', () => void decide('approve'));
  document.getElementById('permission-later').addEventListener('click', () => void decide('later'));
  document.getElementById('permission-deny').addEventListener('click', () => void decide('deny'));
  reopenRequest.addEventListener('click', () => {
    if (pendingRequest) renderControlRequest({ ...pendingRequest, deferred: false });
  });

  const unsubs = [
    window.nexusOverlay.onSettings(applySettings),
    window.nexusOverlay.onEvent(handleEvent),
    window.nexusOverlay.onProgress?.(renderProgress),
    window.nexusOverlay.onControlRequest(renderControlRequest),
    window.nexusOverlay.onControlDecision(clearControlRequest),
    window.nexusOverlay.onReset(() => { resetModalState(); progressPanel.classList.add('hidden'); root.classList.remove('user-control', 'stopped'); hide(0); }),
  ];
  window.addEventListener('beforeunload', () => {
    if (hideTimer) clearTimeout(hideTimer);
    for (const u of unsubs) u?.();
  });
})();
