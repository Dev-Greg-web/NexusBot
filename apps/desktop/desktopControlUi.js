(function () {
  const escapeAttr = (text) => String(text || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let busy = false;

  function renderDesktopControlToggle(control) {
    const mode = control?.settings?.desktopControlMode || 'cooperative';
    const owner = control?.lease?.owner;
    const active = owner === 'AI';
    const isUserOwned = mode === 'user_control' || owner === 'USER';
    const label = active ? 'ODZYSKAJ' : isUserOwned || owner === 'PAUSED' ? 'PAUSED' : '';
    if (!label) return '';
    const title = active
      ? 'Natychmiast odbierz kontrolę NEXUS-owi'
      : isUserOwned
        ? 'Zwolnij pulpit dla Computeriusa'
        : 'Przejmij pulpit dla użytkownika';
    const hotkey = control?.reclaimHotkeyAvailable === false ? ' · Skrót Ctrl+Shift+F11 niedostępny w Windows' : ' · Ctrl+Shift+F11';
    return `<button class="island-control-btn${active ? ' is-reclaim' : ''}" id="desktop-control-toggle" type="button"${busy ? ' disabled' : ''} title="${escapeAttr(`${title}${active ? hotkey : ''} · ${control?.lease?.reason || mode}`)}">${label}</button>`;
  }

  function handleDesktopControlClick(event, control) {
    const btn = event.target.closest('#desktop-control-toggle');
    if (!btn || busy) return Boolean(btn);
    busy = true;
    btn.disabled = true;
    const done = () => {
      busy = false;
      const cur = document.getElementById('desktop-control-toggle');
      if (cur) cur.disabled = false;
    };
    if (control?.lease?.owner === 'AI') {
      void Promise.resolve(window.nexusDock.reclaimDesktopControl())
        .catch((err) => console.warn('[dock] reclaim failed:', err?.message || err))
        .finally(done);
      return true;
    }
    const mode = control?.settings?.desktopControlMode;
    const owner = control?.lease?.owner;
    const nextMode = mode === 'user_control' || owner === 'USER' ? 'cooperative' : 'user_control';
    void Promise.resolve(window.nexusDock.setDesktopControlMode(nextMode))
      .catch((err) => console.warn('[dock] mode switch failed:', err?.message || err))
      .finally(done);
    return true;
  }

  window.nexusDesktopControlUi = { renderDesktopControlToggle, handleDesktopControlClick };
})();
