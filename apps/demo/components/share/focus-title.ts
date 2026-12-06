/**
 * After a password screen gives way, focus goes to the new screen's title (its h1) rather than
 * falling to the page; nothing moves when focus is already somewhere.
 */
export function focusTitle(root: HTMLElement | null): void {
  if (!root || (document.activeElement && document.activeElement !== document.body)) return;
  const title = root.querySelector<HTMLElement>("h1");
  if (!title) return;
  if (!title.hasAttribute("tabindex")) title.setAttribute("tabindex", "-1");
  title.focus({ preventScroll: true });
}
