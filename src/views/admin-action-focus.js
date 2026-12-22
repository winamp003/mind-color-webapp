// A full app render restores the previous button first. Move only the new task's
// focus once, even when the account list and audit history finish independently.
const seen = new WeakSet();
export function syncAdminActionFocus(state) {
  const request = state?.reveal;
  if (!request || seen.has(request)) return;
  const doc = globalThis.document;
  if (!doc?.getElementById(request.target)) {
    seen.add(request);
    return;
  }
  const later = globalThis.requestAnimationFrame || (callback => callback());
  later(() => {
    if (state.reveal !== request || seen.has(request)) return;
    // Approvals and role changes refresh the directory above this result. Its
    // rows disappear temporarily, so wait for the render that restores them.
    if (doc.querySelector?.('#admin-directory-section[aria-busy="true"]')) return;
    seen.add(request);
    const target = doc.getElementById(request.target);
    if (!target?.isConnected || target.disabled || doc.querySelector?.('dialog[open]')) return;
    const context = request.context && doc.getElementById(request.context);
    (context || target).scrollIntoView({ block: 'center', behavior: 'instant' });
    if (context) target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    target.focus({ preventScroll: true });
  });
}
