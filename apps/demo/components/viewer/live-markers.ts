import type { AnchorState, MarkerLook } from "@pinpoint/live-overlay/protocol";
import { commenterColor } from "@/lib/brand-palette";
import { MAX_MARKER_LABEL_LENGTH } from "@/lib/live/messages";
import type { Comment, CommentPriority } from "@/lib/store/types";
import { anchorNote } from "./pin-label";

/**
 * How a live pin's marker looks (D14's fallback): the overlay draws it in the
 * frame, so it gets the parent's pin as data, in the colors `Pin` paints with.
 * Whatever goes in it is in the client's page, which can read it: only what the
 * marker draws (its number, colors, priority dot and team-only lock) and a short
 * name. Who wrote it, priority words and reactions stay in the parent's own UI.
 * Client-safe.
 */

/** A resolved pin: `--resolved-pin`, `--on-resolved-pin` and `--resolved-pin-line` (globals.css). */
export const RESOLVED_MARKER = { fill: "#c8ffc8", ink: "#004132", line: "#004132" } as const;

/** A priority's corner dot on a pin: `--pin-must` and the rest (globals.css, U3). */
export const MARKER_DOT: Record<CommentPriority, string> = {
  must: "#bd001d",
  should: "#b87700",
  nit: "#62626b",
};

/** The fill, number and edge colors `commentTone` gives the pin. */
function colorsOf(comment: Comment): Pick<MarkerLook, "fill" | "ink" | "line"> {
  if (comment.status === "resolved") return RESOLVED_MARKER;
  const { hex, ink } = commenterColor(comment.author);
  return { fill: hex, ink };
}

/**
 * A marker's accessible name in the page: "Comment 3", with ", covered" or ", element not found"
 * as its pin's is (W41), in `pinLabel`'s words. No author, team-only, priority or reactions.
 */
export function markerName(number: string, state?: AnchorState): string {
  return `Comment ${number}${anchorNote(state)}`.slice(0, MAX_MARKER_LABEL_LENGTH);
}

/** The marker for `comment`, numbered `number`, with its short name in `state` (`markerName`). */
export function markerLook(comment: Comment, number: string, state?: AnchorState): MarkerLook {
  return {
    id: comment.id,
    number,
    label: markerName(number, state),
    ...colorsOf(comment),
    ...(comment.priority ? { dot: MARKER_DOT[comment.priority] } : {}),
    ...(comment.teamOnly ? { lock: true as const } : {}),
  };
}
