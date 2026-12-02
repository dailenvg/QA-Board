/** What moving a pin says (§8.3, W6): the More item, the move bar, its layer, and the results. */
export const PIN_MOVE_COPY = {
  item: "Move pin",
  bar: (number: string) => `Moving pin ${number}`,
  cancel: "Cancel",
  save: "Save",
  layer: (number: string) => `Move pin ${number}`,
  help: "Click or tap where the pin should go, or use the arrow keys to move it (hold Shift for bigger steps). Press Enter or choose Save to keep it there. Press Escape or choose Cancel to put it back.",
  /** Said by the toast only: the layer's live region stays quiet for a save (W6). */
  moved: (number: string) => `Pin ${number} moved`,
  undo: "Undo",
  /** Said by the layer's live region: Escape, Cancel, or a drag the browser cancelled. */
  stays: (number: string) => `Pin ${number} stays where it was.`,
  failed: "Couldn't move the pin.",
  retry: "Retry",
} as const;
