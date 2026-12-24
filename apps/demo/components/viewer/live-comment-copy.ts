/**
 * The words of commenting on the live site (M5 PR 4b-2): the keyboard
 * crosshair's description and readout, and a draft kept from sending
 * because live websites were turned off (a member's, or a guest's).
 */
export const LIVE_COMMENT_COPY = {
  /** W45: the crosshair layer's description (sr-only). */
  help: "Click or tap an element on the site to comment on it. With a keyboard, use the arrow keys to move the crosshair (hold Shift for bigger steps) and press Enter to place a pin on the element under it. Page Up and Page Down scroll the site, Home and End jump to its top and bottom, H hides or shows pins, and Escape leaves Comment mode.",
  /** The crosshair layer's name, as the snapshot's (`CommentOverlay`). */
  canvas: "Comment canvas",
  /** W44: the polite readout when nothing of the page is under the crosshair. */
  nothingHere: "No element here",
  /** W54 (member): the composer's note after 422 `live-off`. */
  keptNote:
    "This comment wasn't sent because live websites are off. Copy your text, then add it on the snapshot.",
  /** W54 (guest): the same note, without a reason (D41). */
  keptNoteGuest:
    "This comment wasn't sent. The live site isn't available now, so copy your text and add it on the snapshot.",
  /** W54: its button, and how the copy went. */
  copyText: "Copy text",
  copied: "Text copied.",
  copyFailed: "Couldn't copy the text. Select it and copy it yourself.",
} as const;
