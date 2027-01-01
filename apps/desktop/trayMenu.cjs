'use strict';

function buildTrayMenuTemplate(opts = {}) {
  const {
    isDockVisible = true,
    onOpenLive,
    onOpenQuickTask,
    onToggleDock,
    onOpenNexus,
    onCheckUpdates,
    onQuit,
  } = opts;

  const safeCall = (fn) => (typeof fn === 'function' ? () => fn() : () => {});

  const items = [
    {
      label: 'NEXUS LIVE',
      sublabel: 'Głos, ekran i asystent na żywo',
      click: safeCall(onOpenLive),
    },
    {
      label: 'Quick Task',
      sublabel: 'Wyślij szybkie zadanie do bota',
      click: safeCall(onOpenQuickTask),
    },
    { type: 'separator' },
    {
      label: isDockVisible ? 'Ukryj Dynamic Island' : 'Pokaż Dynamic Island',
      click: safeCall(onToggleDock),
    },
    {
      label: 'Otwórz NEXUS',
      click: safeCall(onOpenNexus),
    },
  ];
  if (typeof onCheckUpdates === 'function') {
    items.push({
      label: 'Sprawdź aktualizacje',
      click: safeCall(onCheckUpdates),
    });
  }
  items.push(
    { type: 'separator' },
    {
      label: 'Zakończ',
      click: safeCall(onQuit),
    },
  );
  return items;
}

module.exports = { buildTrayMenuTemplate };
