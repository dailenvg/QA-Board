type Input = "keyboard" | "pointer";

let last: Input = "keyboard";

if (typeof document !== "undefined") {
  document.addEventListener("keydown", () => (last = "keyboard"), true);
  // Only a real press: motion's press gesture and `closeOverlays` dispatch their own
  // pointerdowns, and motion does so for Enter on a focused button.
  document.addEventListener("pointerdown", (event) => event.isTrusted && (last = "pointer"), true);
}

/**
 * Whether the user's latest input was the keyboard. A browser decides `:focus-visible` for a
 * script's `focus()` from its own heuristics, which count typing in a field as keyboard use even
 * when the user then pressed a button with the mouse.
 */
export function lastInputWasKeyboard(): boolean {
  return last === "keyboard";
}
