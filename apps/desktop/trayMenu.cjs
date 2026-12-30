'use strict';

function buildTrayMenuTemplate(opts = {}) {
  const {
    isDockVisible = true,
    onOpenLive,
    onOpenQuickTask,
    onToggleDock,
    onOpenNexus,
    onQuit,
  } = opts;

  const safeCall = (fn) => (typeof fn === 'function' ? () => fn() : () => {});

  return [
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
    { type: 'separator' },
    {
      label: 'Zakończ',
      click: safeCall(onQuit),
    },
  ];
}

module.exports = { buildTrayMenuTemplate };
