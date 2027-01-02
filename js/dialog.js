// Native Dialoge übernehmen Fokus, Escape und die Rückkehr zum Auslöser.
(() => {
  'use strict';

  // X, Abbrechen und optional der Hintergrund nehmen denselben Weg wie Escape.
  // Bereichsspezifische cancel-Handler können z. B. einen Verlaufsschritt zurückgehen.
  document.addEventListener('click', event => {
    if (event.defaultPrevented) return;
    const dialog = event.target.closest('dialog[open]');
    if (!dialog) return;
    const backdrop = event.target === dialog && dialog.matches('[data-dialog-backdrop]:modal');
    if (!backdrop && !event.target.closest('[data-dialog-close]')) return;

    if (dialog.requestClose) dialog.requestClose();
    else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
  });

  // Nur der Bestätigungsbutton im Formular mit method="dialog" liefert "confirm".
  async function confirm(id) {
    const dialog = document.getElementById(id);
    if (!dialog || dialog.open) return false;
    dialog.returnValue = '';
    dialog.showModal();
    await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
    return dialog.returnValue === 'confirm';
  }

  window.PadelDialog = { confirm };
})();
