import type { AnchorState } from "@pinpoint/live-overlay/protocol";
import { PRIORITY_LABEL } from "@/lib/store/priority";
import type { Comment, CommentPriority } from "@/lib/store/types";
import { pinReactionsNote } from "./reaction-copy";
import type { Placement } from "./surface";

const spoken = (priority: CommentPriority) => PRIORITY_LABEL[priority].toLowerCase();

/** What a live pin's name adds for its element (W26, W41): covered, or gone. */
const ANCHOR_NOTE: Partial<Record<AnchorState, string>> = {
  occluded: ", covered",
  missing: ", element not found",
};

/** ", covered" or ", element not found" for a live pin's element in `state`; else empty. */
export function anchorNote(state?: AnchorState): string {
  return (state && ANCHOR_NOTE[state]) ?? "";
}

/**
 * A pin's accessible name: "Comment 3 by Ana", or "Comment T1 by Ana, team only", then
 * ", resolved", ", must fix", a live pin's element (", covered", W41) and the reactions (W27)
 * as they apply. Pins on the stage are always on its page, so they never say which (W26).
 */
export function pinLabel(
  number: string,
  { author, status, priority, teamOnly, reactions }: Comment,
  state?: AnchorState,
): string {
  const team = teamOnly ? ", team only" : "";
  const resolved = status === "resolved" ? ", resolved" : "";
  const rank = priority ? `, ${spoken(priority)}` : "";
  const anchor = anchorNote(state);
  return `Comment ${number} by ${author}${team}${resolved}${rank}${anchor}${pinReactionsNote(reactions)}`;
}

/**
 * What a comment card's name adds for where its live pin is (W26): another page
 * (", on /pricing"), or its element gone or hidden there. Empty otherwise.
 */
export function placementNote(placement: Placement | null): string {
  switch (placement?.kind) {
    case "route":
      return `, on ${placement.route}`;
    case "not-found":
      return ", element not found";
    case "hidden":
      return ", element hidden";
    default:
      return "";
  }
}
