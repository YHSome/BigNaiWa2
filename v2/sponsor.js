(() => {
  'use strict';
  const dialog = document.getElementById('sponsorDialog');
  const button = document.getElementById('sponsorBtn');
  button.addEventListener('click', () => {
    if (!dialog.open) dialog.showModal();
  });
  document.getElementById('sponsorClose').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  // Keep game hotkeys from acting through the payment dialog.
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  dialog.addEventListener('close', () => button.focus({ preventScroll: true }));
})();
