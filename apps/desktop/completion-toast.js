(function () {
  const card = document.getElementById('toast-card');
  const agentEl = document.getElementById('toast-agent');
  const subEl = document.getElementById('toast-sub');
  const hotkeyEl = document.getElementById('toast-hotkey');
  let current = null;

  const openCurrent = () => {
    if (!current) return;
    void window.nexusCompletionToast.openAgent({ agentId: current.agentId, taskId: current.taskId });
  };

  document.getElementById('toast-main').addEventListener('click', openCurrent);
  document.getElementById('toast-open').addEventListener('click', openCurrent);
  document.getElementById('toast-term').addEventListener('click', () => {
    void window.nexusCompletionToast.openTerminal({ agentId: current?.agentId });
  });
  document.getElementById('toast-close').addEventListener('click', () => {
    void window.nexusCompletionToast.dismiss();
  });

  card.addEventListener('mouseenter', () => { void window.nexusCompletionToast.setPaused(true); });
  card.addEventListener('mouseleave', () => { void window.nexusCompletionToast.setPaused(false); });

  const unsubShow = window.nexusCompletionToast.onShow((payload) => {
    current = payload || {};
    agentEl.textContent = current.agentName || 'Agent';
    const sub = String(current.summary || '').trim();
    subEl.textContent = sub || 'Kliknij, aby przejść do odpowiedzi';
    if (current.hotkeyLabel) {
      hotkeyEl.textContent = current.hotkeyLabel;
      hotkeyEl.classList.remove('hidden');
    } else {
      hotkeyEl.classList.add('hidden');
    }
    card.classList.remove('hidden');
  });

  const unsubHide = window.nexusCompletionToast.onHide(() => {
    card.classList.add('hidden');
  });

  window.addEventListener('beforeunload', () => { unsubShow?.(); unsubHide?.(); });
})();
