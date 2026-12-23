import type { AnchorState } from "@pinpoint/live-overlay/protocol";
import { sameRoute } from "@/lib/live/comment-live";
import type { Comment, Page, ProjectSource, Snapshot } from "@/lib/store/types";
import { liveKey } from "./live-pins";
import type { ViewerMode } from "./types";

type SourceKind = ProjectSource["kind"];

/** What the stage can show of a project: a website, or the page being viewed. */
export type StageSource = { kind: "url" } | { kind: "pages"; page: Page };

/** What the stage shows, and so which pins it can draw. */
export type Surface =
  /**
   * A website's own iframe, framed straight from the site (Browse mode, live websites off).
   * Only older, frame-anchored pins are drawn on it.
   */
  | { kind: "frame" }
  /** The live site through Squint's proxy (live websites on), at `route` (D19). */
  | { kind: "live"; route: string }
  | { kind: "page"; page: Page }
  /** `snapshot` is null until a website project's first capture lands. */
  | { kind: "snapshot"; snapshot: Snapshot | null };

/** What the person picked in the StageBar's switch (W35): the live site or its snapshot. */
export type SurfacePick = "live" | "snapshot";

/** A website's live session, with live websites on for its workspace (D19, D39). */
export interface LiveState {
  /** The person's pick, or the one remembered from it; `live` when there's none. */
  pick: SurfacePick;
  /** A session is on its way or showing; false once it can't show (a refusal, a failed load). */
  usable: boolean;
  /** The frame's page, as the overlay last reported it. */
  route: string;
}

/** Where a comment's pin was placed, when that isn't the surface new comments go on. */
export type Placement =
  /**
   * A website comment from before snapshots, anchored to the visible frame. `listOnly`: live
   * websites are on, so there's no plain frame to draw it on, and it shows in the list only (U34).
   */
  | { kind: "frame"; listOnly?: true }
  | { kind: "earlier"; at: number }
  /** Its snapshot is no longer in the saved data. */
  | { kind: "missing" }
  /** Placed on the latest snapshot, while the live site is on the stage (W59). */
  | { kind: "snapshot" }
  /** Placed on the live site, on another page than the one on the stage (W10). */
  | { kind: "route"; route: string }
  /** On the live site's page on the stage, but its element isn't there (W9). */
  | { kind: "not-found" }
  /** On the live site's page on the stage, but its element is hidden (W41). */
  | { kind: "hidden" };

/** What's on the stage, for the chips that say where a comment's pin is (M7). */
export interface PlacementStage {
  /** Live websites are on for this website project: legacy frame pins are listed only (U34). */
  liveOn: boolean;
  /** The live site's page, while the live site is on the stage; null otherwise. */
  liveRoute: string | null;
  /** Where the live site's pins stand against their elements, by comment id (D33). */
  anchors: ReadonlyMap<string, AnchorState>;
}

export const NO_LIVE_STAGE: PlacementStage = { liveOn: false, liveRoute: null, anchors: new Map() };

/** Viewer state that shows a comment's own surface. */
export interface SurfaceTarget {
  mode: ViewerMode | null;
  viewedSnapshotId: string | null;
  /** The page to show; null leaves the page as it is. */
  pageId: string | null;
  /** The live site's page to show, for a comment placed on it. */
  route?: string;
}

/**
 * Websites: the site in Browse mode, a snapshot in Comment mode (the viewed
 * one, else the latest). With live websites off, the site is its own frame.
 * With them on (`live`), it's the live site when it was picked and can show,
 * and the snapshot otherwise: the snapshot is the only fallback, never the
 * plain frame (D39). Comment mode stays on the snapshot until live pins can be
 * placed (D50). Page projects: the page, unless an older snapshot from the
 * project's website days is being viewed.
 */
export function stageSurface(
  source: StageSource,
  mode: ViewerMode,
  viewed: Snapshot | null,
  latest: Snapshot | null,
  live: LiveState | null = null,
): Surface {
  if (source.kind === "pages") {
    return viewed ? { kind: "snapshot", snapshot: viewed } : { kind: "page", page: source.page };
  }
  if (live) {
    const showsLive = mode === "browse" && live.pick === "live" && live.usable && !viewed;
    return showsLive
      ? { kind: "live", route: live.route }
      : { kind: "snapshot", snapshot: viewed ?? latest };
  }
  if (mode === "browse") return { kind: "frame" };
  return { kind: "snapshot", snapshot: viewed ?? latest };
}

export function surfaceKey(surface: Surface): string {
  if (surface.kind === "snapshot") return `snapshot:${surface.snapshot?.id ?? "none"}`;
  if (surface.kind === "live") return liveKey(surface.route);
  return surface.kind === "page" ? `page:${surface.page.id}` : surface.kind;
}

/**
 * Key of the surface a comment's pin is drawn on. A live comment's is its
 * route's (`liveKey`): it's pinned only while the live site shows that page,
 * where the overlay puts it on its element, never on the plain frame.
 */
export function commentSurfaceKey(comment: Comment): string {
  if (comment.live) return liveKey(comment.live.route);
  if (comment.snapshotId) return `snapshot:${comment.snapshotId}`;
  return comment.pageId ? `page:${comment.pageId}` : "frame";
}

/**
 * Where a comment's pin is, when the stage can't show it as it is (M7): on
 * another page of the live site, its element gone or hidden there, on the
 * snapshot while the live site is on the stage, an earlier or missing
 * snapshot, or a legacy frame. Null when the stage shows it.
 */
export function placementOf(
  comment: Comment,
  kind: SourceKind,
  snapshots: ReadonlyMap<string, Snapshot>,
  latestId: string | null,
  stage: PlacementStage = NO_LIVE_STAGE,
): Placement | null {
  if (comment.live) return livePlacement(comment, comment.live.route, stage);
  if (!comment.snapshotId) {
    if (kind !== "url") return null;
    return stage.liveOn ? { kind: "frame", listOnly: true } : { kind: "frame" };
  }
  const snapshot = snapshots.get(comment.snapshotId);
  if (!snapshot) return { kind: "missing" };
  if (kind === "url" && snapshot.id === latestId) {
    return stage.liveRoute === null ? null : { kind: "snapshot" };
  }
  return { kind: "earlier", at: snapshot.createdAt };
}

/** A live comment's chip: its page when another is on the stage, else its element's state. */
function livePlacement(comment: Comment, route: string, stage: PlacementStage): Placement | null {
  if (stage.liveRoute === null || !sameRoute(route, stage.liveRoute)) {
    return { kind: "route", route };
  }
  const state = stage.anchors.get(comment.id);
  if (state === "missing") return { kind: "not-found" };
  return state === "hidden" ? { kind: "hidden" } : null;
}

/** How to bring a comment's surface onto the stage, or null when it can't be shown. */
export function surfaceTargetOf(
  comment: Comment,
  kind: SourceKind,
  snapshots: ReadonlyMap<string, Snapshot>,
  latestId: string | null,
): SurfaceTarget | null {
  if (comment.live) {
    return { mode: "browse", viewedSnapshotId: null, pageId: null, route: comment.live.route };
  }
  if (!comment.snapshotId) {
    return {
      mode: kind === "url" ? "browse" : null,
      viewedSnapshotId: null,
      pageId: comment.pageId ?? null,
    };
  }
  if (!snapshots.has(comment.snapshotId)) return null;
  if (kind === "pages") {
    return { mode: null, viewedSnapshotId: comment.snapshotId, pageId: null };
  }
  const viewedSnapshotId = comment.snapshotId === latestId ? null : comment.snapshotId;
  return { mode: "comment", viewedSnapshotId, pageId: null };
}

/**
 * A comment's pin in its surface's px (a snapshot's page px, a page's natural
 * px), as its crop's `rect` is. Null when the surface's size isn't known: a
 * frame-anchored pin, a missing snapshot, a page migrated without its size.
 */
export function pinInSurface(
  comment: Comment,
  snapshots: ReadonlyMap<string, Snapshot>,
  pages: readonly Page[],
): { x: number; y: number } | null {
  const surface = comment.snapshotId
    ? snapshots.get(comment.snapshotId)
    : pages.find((page) => page.id === comment.pageId);
  if (!surface?.width || !surface.height) return null;
  return { x: (comment.x / 100) * surface.width, y: (comment.y / 100) * surface.height };
}
