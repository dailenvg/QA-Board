import type { Comment, Snapshot } from "./types";

/** The device widths a website project is reviewed at. */
export type Breakpoint = "desktop" | "tablet" | "mobile";

export const BREAKPOINTS: readonly Breakpoint[] = ["desktop", "tablet", "mobile"];

/** Each breakpoint's name, as the viewer's switch and client activity emails show it. */
export const BREAKPOINT_LABEL: Record<Breakpoint, string> = {
  desktop: "Desktop",
  tablet: "Tablet",
  mobile: "Mobile",
};

/** Page width in CSS px each breakpoint is captured (and framed) at. */
export const BREAKPOINT_WIDTH: Record<Breakpoint, number> = {
  desktop: 1440,
  tablet: 768,
  mobile: 390,
};

/**
 * The breakpoint a page width belongs to. Snapshots taken before breakpoints
 * were captured at the stage's width, so the bands are wide enough to place
 * those sensibly too.
 */
export function breakpointOf(width: number): Breakpoint {
  if (width >= 1024) return "desktop";
  return width >= 640 ? "tablet" : "mobile";
}

/**
 * Where a website comment is listed: the breakpoint it was placed at on the
 * live site, else its snapshot's. Comments from before snapshots (anchored to
 * the full-width live frame) and comments whose snapshot is gone are listed
 * under Desktop.
 */
export function breakpointOfComment(
  comment: Comment,
  snapshots: ReadonlyMap<string, Snapshot>,
): Breakpoint {
  if (comment.live) return comment.live.breakpoint;
  const snapshot = comment.snapshotId ? snapshots.get(comment.snapshotId) : undefined;
  return snapshot ? breakpointOf(snapshot.width) : "desktop";
}

/** Active (unresolved) comments at each breakpoint, for the breakpoint switcher. */
export function activeByBreakpoint(
  comments: readonly Comment[],
  snapshots: ReadonlyMap<string, Snapshot>,
): Record<Breakpoint, number> {
  const counts: Record<Breakpoint, number> = { desktop: 0, tablet: 0, mobile: 0 };
  for (const comment of comments) {
    if (comment.status === "active") counts[breakpointOfComment(comment, snapshots)] += 1;
  }
  return counts;
}

/** The comments listed at `breakpoint` (`breakpointOfComment`). */
export function commentsAtBreakpoint(
  comments: readonly Comment[],
  snapshots: ReadonlyMap<string, Snapshot>,
  breakpoint: Breakpoint,
): Comment[] {
  return comments.filter((comment) => breakpointOfComment(comment, snapshots) === breakpoint);
}

/** Whether comments (open or resolved) are listed at more than one breakpoint. */
export function spansBreakpoints(
  comments: readonly Comment[],
  snapshots: ReadonlyMap<string, Snapshot>,
): boolean {
  const seen = new Set(comments.map((comment) => breakpointOfComment(comment, snapshots)));
  return seen.size > 1;
}
