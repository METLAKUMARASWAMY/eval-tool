/** For a dialog or menu that has just closed: gives the focus back to what opened it.
 *
 * Radix calls this a moment after the close. Someone quick may already be in another menu, dialog
 * or field by then, and taking the focus away would close it.
 */
export function giveFocusBack(event: Event, opener: Element | null) {
  const movedOn = document.activeElement && document.activeElement !== document.body;
  if (movedOn) event.preventDefault();
  else if (opener instanceof HTMLElement && opener.isConnected) { event.preventDefault(); opener.focus({ preventScroll: true }); }
}
