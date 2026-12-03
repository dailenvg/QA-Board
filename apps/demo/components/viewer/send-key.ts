/** What `sendsOnEnter` reads from a keydown (React's, or the DOM's `KeyboardEvent`). */
export interface SendKey {
  key: string;
  shiftKey: boolean;
  /** True while an input method (Japanese, Chinese, Korean…) is composing a word. */
  isComposing: boolean;
  /** 229 on the Enter that ends a composition in Safari, which reports `isComposing` false. */
  keyCode?: number;
}

/** The keyCode browsers give a key the input method takes. */
export const IME_KEY_CODE = 229;

/**
 * Whether a keydown in a reply (or comment) box sends it: Enter does (U2);
 * Shift+Enter adds a new line; an Enter that picks an input method's word
 * only picks it.
 */
export function sendsOnEnter(event: SendKey): boolean {
  return (
    event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== IME_KEY_CODE
  );
}

/** What a keydown in the new-comment composer does, with whether it came from a text field. */
export interface ComposerKey extends SendKey {
  inField: boolean;
}

/**
 * The composer's own keys: Escape cancels, from anywhere in it; Enter posts from its name or
 * comment field, as `sendsOnEnter` says (never Shift+Enter, nor an input method's Enter, Safari's
 * keyCode 229 included). Null for anything else. The mention picker, while open, takes its keys
 * first and stops them here.
 */
export function composerKey(event: ComposerKey): "cancel" | "post" | null {
  if (event.key === "Escape") return "cancel";
  return event.inField && sendsOnEnter(event) ? "post" : null;
}

/**
 * Whether a keydown in an editor saves it: Cmd or Ctrl with Enter, never an input method's
 * Enter (Safari's keyCode 229 included), so picking a word never saves half an edit.
 */
export function savesOnModEnter(event: SendKey & { metaKey: boolean; ctrlKey: boolean }): boolean {
  return (
    event.key === "Enter" &&
    (event.metaKey || event.ctrlKey) &&
    !event.isComposing &&
    event.keyCode !== IME_KEY_CODE
  );
}
