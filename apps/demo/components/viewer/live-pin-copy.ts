import { BREAKPOINT_LABEL } from "@/lib/store/breakpoints";
import type { CommentLive } from "@/lib/live/comment-live";

/** What the live site's pins say (§10): edge markers, route changes, Hide pins, a missing pin. */
export const LIVE_PIN_COPY = {
  /** W39, polite. */
  nowOn: (route: string) => `Now on ${route}`,
  /** W43: an edge marker's name holds its visible count and starts with the verb. */
  edge: (count: number, edge: "above" | "below") =>
    count === 1 ? `Show 1 comment ${edge}` : `Show the nearest of ${count} comments ${edge}`,
  /** W57. */
  hide: "Hide pins",
  show: "Show pins",
  hideTip: "Hide pins (H)",
  showTip: "Show pins (H)",
  hidden: "Pins hidden",
  shown: "Pins shown",
} as const;

/**
 * W47a: the popover's note for a pin whose element is gone, naming the element when its label
 * was read. The screenshot sentence only when the comment has one.
 */
export function missingNote(label: string | undefined, hasCrop: boolean): string {
  const lead = label
    ? `Squint can't find the element this was placed on: ${label}.`
    : "Squint can't find the element this was placed on.";
  const shot = hasCrop ? " The screenshot shows what was there." : "";
  return `${lead} The page may have changed.${shot}`;
}

/** Get info's rows for a comment placed on the live site (W22, W48, U24). */
export function liveInfoRows(live: CommentLive): Array<{ label: string; value: string }> {
  return [
    { label: "Placed on", value: `${live.route} on the live site` },
    {
      label: "Breakpoint",
      value: `${BREAKPOINT_LABEL[live.breakpoint]}, ${live.viewport.width}px wide`,
    },
    { label: "Element", value: live.anchor.label ?? "Not recorded" },
  ];
}
