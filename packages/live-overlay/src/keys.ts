import type { Post } from "./post";
import type { RelayedKey } from "./protocol";

/**
 * Relays from inside the frame to the parent (S3, S6): C, Escape and H, so
 * the viewer's shortcuts work while the site has focus; and every
 * pointerdown, so the parent can close its popovers. A key is relayed only
 * when it isn't typed into something editable, carries no modifier, and the
 * page didn't handle it itself (`defaultPrevented`, checked once the event
 * has reached all of the page's listeners).
 */

const KEYS: Record<string, RelayedKey> = { c: "C", C: "C", h: "H", H: "H", Escape: "Escape" };

/** Input types that take typing. */
const TYPED_INPUTS = new Set([
  "",
  "text",
  "search",
  "email",
  "url",
  "tel",
  "password",
  "number",
  "date",
  "datetime-local",
  "month",
  "time",
  "week",
]);
const TEXT_ROLES = new Set(["textbox", "searchbox", "combobox", "spinbutton"]);

export function isEditable(target: EventTarget | null): boolean {
  if (!target || (target as Node).nodeType !== 1) return false;
  const element = target as HTMLElement;
  const tag = element.localName;
  if (tag === "textarea" || tag === "select") return true;
  if (tag === "input") {
    return TYPED_INPUTS.has((element.getAttribute("type") ?? "").toLowerCase());
  }
  if (element.isContentEditable) return true;
  return TEXT_ROLES.has((element.getAttribute("role") ?? "").toLowerCase());
}

function relayedKey(event: KeyboardEvent): RelayedKey | null {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.isComposing) {
    return null;
  }
  return Object.prototype.hasOwnProperty.call(KEYS, event.key) ? (KEYS[event.key] ?? null) : null;
}

export function relayInput(win: Window, post: Post): void {
  win.addEventListener(
    "keydown",
    (event) => {
      const key = relayedKey(event);
      if (!key || isEditable(event.composedPath()[0] ?? event.target)) return;
      win.setTimeout(() => {
        if (!event.defaultPrevented) post({ type: "key", key });
      }, 0);
    },
    { capture: true },
  );
  win.addEventListener("pointerdown", () => post({ type: "pointerdown" }), {
    capture: true,
    passive: true,
  });
}
