// A file chosen in the system picker (or taken with the camera) arrives as a change event on the
// input that opened the picker. The page is redrawn with app.innerHTML, and a redraw can happen
// while the picker is open: a late server answer, a record update or a token refresh. The input
// that opened the picker is then no longer on the page, its change event never reaches the app's
// listener on #app, and the choice used to be lost without a word (2026-12-24, found when the
// roster keyboard test failed once). Just before a redraw, each file input that is about to leave
// the page is told to pass a later choice on to the input with the same id that took its place.
// The choice goes through the app's usual change handling there, with all of its checks: nothing
// is passed on when that input is missing (another page, signed out) or switched off.
const marker = Symbol('file-pick-forward');

export function forwardFilePick(root, input) {
  if (!input || input.isConnected || !input.files?.length || !input.id) return false;
  const id = globalThis.CSS?.escape ? globalThis.CSS.escape(input.id) : input.id;
  const current = root?.querySelector?.('#' + id);
  if (!current || current === input || current.type !== 'file' || current.disabled) return false;
  // The old input keeps its list: the browser shares it, and clearing it would empty both.
  current.files = input.files;
  current.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

// Call right before the page is redrawn.
export function keepFilePicks(root) {
  for (const input of root?.querySelectorAll?.('input[type="file"][id]') || []) {
    if (input[marker]) continue;
    input[marker] = true;
    input.addEventListener('change', () => forwardFilePick(root, input));
  }
}
