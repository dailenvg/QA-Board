/** What placing a live pin again says (W47b): its button, the placing line, and the results. */
export const PLACE_AGAIN_COPY = {
  button: "Place again",
  /** The placing line, `role="status"`. */
  placing: "Click where this comment belongs, or press Escape to cancel.",
  /** The bar's way out on touch screens, which have no Escape: Move pin's word. */
  cancel: "Cancel",
  placed: (number: string) => `Pin ${number} placed again`,
  failed: "Couldn't place the pin again.",
} as const;
