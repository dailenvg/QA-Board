import type { AnchorState } from "@pinpoint/live-overlay/protocol";
import { describe, expect, it } from "vitest";
import type { Comment, Page, Snapshot } from "@/lib/store/types";
import {
  commentSurfaceKey,
  pinInSurface,
  placementOf,
  stageSurface,
  surfaceKey,
  surfaceTargetOf,
} from "./surface";

const snapshot = (id: string, createdAt: number): Snapshot => ({
  id,
  projectId: "p",
  width: 1280,
  height: 3000,
  createdAt,
  blobKey: `snapshot:${id}`,
  sourceUrl: "https://example.com/",
});

const older = snapshot("old", 1);
const latest = snapshot("new", 2);
const snapshots = new Map([
  [older.id, older],
  [latest.id, latest],
]);

const page: Page = { id: "p2", blobKey: "page:p2", name: "pricing.png" };
const URL_STAGE = { kind: "url" } as const;
const PAGE_STAGE = { kind: "pages", page } as const;

const comment = (snapshotId?: string, pageId?: string): Comment => ({
  id: "c",
  projectId: "p",
  x: 1,
  y: 1,
  body: "b",
  author: "a",
  status: "active",
  createdAt: 1,
  updatedAt: 1,
  ...(snapshotId ? { snapshotId } : {}),
  ...(pageId ? { pageId } : {}),
});

/** A comment placed on the live site, on `route`. */
const placedLive = (route: string): Comment => ({
  ...comment(),
  id: "live-1",
  live: {
    route,
    anchor: { selector: "#buy", xPct: 50, yPct: 50, viewportXPct: 10, viewportYPct: 10 },
    viewport: { width: 1440, height: 900 },
    breakpoint: "desktop",
  },
});

/** Live websites on, with the live site on `route` (null: the snapshot on the stage). */
const liveStage = (route: string | null, state?: AnchorState) => ({
  liveOn: true,
  liveRoute: route,
  anchors: new Map<string, AnchorState>(state ? [["live-1", state]] : []),
});

describe("stageSurface", () => {
  it("shows the live frame in Browse and a snapshot in Comment mode for websites", () => {
    expect(stageSurface(URL_STAGE, "browse", null, latest)).toEqual({ kind: "frame" });
    expect(stageSurface(URL_STAGE, "comment", null, latest)).toEqual({
      kind: "snapshot",
      snapshot: latest,
    });
    expect(stageSurface(URL_STAGE, "comment", older, latest)).toEqual({
      kind: "snapshot",
      snapshot: older,
    });
    expect(surfaceKey(stageSurface(URL_STAGE, "comment", null, null))).toBe("snapshot:none");
  });

  it("shows the page for page projects unless an older snapshot is viewed", () => {
    expect(stageSurface(PAGE_STAGE, "comment", null, latest)).toEqual({ kind: "page", page });
    expect(surfaceKey(stageSurface(PAGE_STAGE, "comment", null, latest))).toBe("page:p2");
    expect(stageSurface(PAGE_STAGE, "browse", older, latest)).toEqual({
      kind: "snapshot",
      snapshot: older,
    });
  });
});

describe("stageSurface with live websites on", () => {
  const live = (pick: "live" | "snapshot", usable: boolean) => ({
    pick,
    usable,
    route: "/pricing",
  });

  it("shows the live site only when it was picked and can show", () => {
    expect(stageSurface(URL_STAGE, "browse", null, latest, live("live", true))).toEqual({
      kind: "live",
      route: "/pricing",
    });
    expect(surfaceKey(stageSurface(URL_STAGE, "browse", null, latest, live("live", true)))).toBe(
      "live:/pricing",
    );
  });

  it("falls back to the snapshot, never the plain frame (D39)", () => {
    for (const state of [live("live", false), live("snapshot", true), live("snapshot", false)]) {
      expect(stageSurface(URL_STAGE, "browse", null, latest, state)).toEqual({
        kind: "snapshot",
        snapshot: latest,
      });
    }
    expect(stageSurface(URL_STAGE, "browse", null, null, live("live", false))).toEqual({
      kind: "snapshot",
      snapshot: null,
    });
  });

  it("shows the live site in Comment mode too, now live pins can be placed (D50 lifted)", () => {
    expect(stageSurface(URL_STAGE, "comment", null, latest, live("live", true))).toEqual({
      kind: "live",
      route: "/pricing",
    });
    expect(stageSurface(URL_STAGE, "comment", null, latest, live("snapshot", true))).toEqual({
      kind: "snapshot",
      snapshot: latest,
    });
  });

  it("shows an earlier snapshot being viewed rather than the live site", () => {
    expect(stageSurface(URL_STAGE, "browse", older, latest, live("live", true))).toEqual({
      kind: "snapshot",
      snapshot: older,
    });
  });

  it("leaves page projects as they are", () => {
    expect(stageSurface(PAGE_STAGE, "browse", null, latest, live("live", true))).toEqual({
      kind: "page",
      page,
    });
  });
});

describe("comment placement", () => {
  it("draws legacy website pins on the frame and page pins on their page", () => {
    expect(commentSurfaceKey(comment())).toBe("frame");
    expect(commentSurfaceKey(comment(undefined, "p2"))).toBe("page:p2");
    expect(commentSurfaceKey(comment("new"))).toBe("snapshot:new");
  });

  it("labels legacy, earlier and missing snapshots, but not the latest", () => {
    expect(placementOf(comment(), "url", snapshots, "new")).toEqual({ kind: "frame" });
    expect(placementOf(comment(undefined, "p2"), "pages", snapshots, "new")).toBeNull();
    expect(placementOf(comment("new"), "url", snapshots, "new")).toBeNull();
    expect(placementOf(comment("old"), "url", snapshots, "new")).toEqual({
      kind: "earlier",
      at: 1,
    });
    expect(placementOf(comment("new"), "pages", snapshots, "new")).toEqual({
      kind: "earlier",
      at: 2,
    });
    expect(placementOf(comment("gone"), "url", snapshots, "new")).toEqual({ kind: "missing" });
  });

  it("lists legacy frame pins only with live websites on", () => {
    expect(placementOf(comment(), "url", snapshots, "new", liveStage(null))).toEqual({
      kind: "frame",
      listOnly: true,
    });
  });

  it("pins a live comment on its page only, whatever trailing slash or campaign tags it has", () => {
    expect(commentSurfaceKey(placedLive("/pricing"))).toBe("live:/pricing");
    expect(commentSurfaceKey(placedLive("/pricing/?utm_source=mail"))).toBe(
      surfaceKey({ kind: "live", route: "/pricing" }),
    );
    expect(commentSurfaceKey(placedLive("/about"))).not.toBe(
      surfaceKey({ kind: "live", route: "/pricing" }),
    );
  });

  describe("chips per stage (M7)", () => {
    it("names a live comment's page whenever that page isn't on the stage", () => {
      const onAbout = placedLive("/about");
      expect(placementOf(onAbout, "url", snapshots, "new", liveStage("/pricing"))).toEqual({
        kind: "route",
        route: "/about",
      });
      // The snapshot on the stage: every live comment says where it is.
      expect(placementOf(placedLive("/pricing"), "url", snapshots, "new", liveStage(null))).toEqual(
        { kind: "route", route: "/pricing" },
      );
    });

    it("says nothing for a live pin on the stage's page, unless its element is hidden or gone", () => {
      const pin = placedLive("/pricing");
      const at = (state?: AnchorState) =>
        placementOf(pin, "url", snapshots, "new", liveStage("/pricing/", state));
      expect(at()).toBeNull();
      expect(at("pending")).toBeNull();
      expect(at("attached")).toBeNull();
      expect(at("occluded")).toBeNull();
      expect(at("hidden")).toEqual({ kind: "hidden" });
      expect(at("missing")).toEqual({ kind: "not-found" });
    });

    it("marks latest-snapshot comments Snapshot only while the live site is on the stage (W59)", () => {
      expect(placementOf(comment("new"), "url", snapshots, "new", liveStage("/"))).toEqual({
        kind: "snapshot",
      });
      expect(placementOf(comment("new"), "url", snapshots, "new", liveStage(null))).toBeNull();
      expect(placementOf(comment("old"), "url", snapshots, "new", liveStage("/"))).toEqual({
        kind: "earlier",
        at: 1,
      });
    });
  });

  it("brings a live comment's page to the live site, in Browse", () => {
    expect(surfaceTargetOf(placedLive("/about"), "url", snapshots, "new")).toEqual({
      mode: "browse",
      viewedSnapshotId: null,
      pageId: null,
      route: "/about",
    });
  });

  it("knows how to bring each comment's surface on stage", () => {
    expect(surfaceTargetOf(comment(), "url", snapshots, "new")).toEqual({
      mode: "browse",
      viewedSnapshotId: null,
      pageId: null,
    });
    expect(surfaceTargetOf(comment("new"), "url", snapshots, "new")).toEqual({
      mode: "comment",
      viewedSnapshotId: null,
      pageId: null,
    });
    expect(surfaceTargetOf(comment("old"), "url", snapshots, "new")).toEqual({
      mode: "comment",
      viewedSnapshotId: "old",
      pageId: null,
    });
    expect(surfaceTargetOf(comment("old"), "pages", snapshots, "new")).toEqual({
      mode: null,
      viewedSnapshotId: "old",
      pageId: null,
    });
    expect(surfaceTargetOf(comment(undefined, "p2"), "pages", snapshots, "new")).toEqual({
      mode: null,
      viewedSnapshotId: null,
      pageId: "p2",
    });
    expect(surfaceTargetOf(comment("gone"), "url", snapshots, "new")).toBeNull();
  });
});

describe("pinInSurface", () => {
  const sized: Page = { ...page, width: 1200, height: 900 };
  const at = (base: Comment): Comment => ({ ...base, x: 25, y: 50 });

  it("turns the pin's percentages into the snapshot's or page's px", () => {
    expect(pinInSurface(at(comment("new")), snapshots, [])).toEqual({ x: 320, y: 1500 });
    expect(pinInSurface(at(comment(undefined, "p2")), snapshots, [sized])).toEqual({
      x: 300,
      y: 450,
    });
  });

  it("is null without a known surface size", () => {
    expect(pinInSurface(at(comment()), snapshots, [sized])).toBeNull();
    expect(pinInSurface(at(comment("gone")), snapshots, [sized])).toBeNull();
    expect(pinInSurface(at(comment(undefined, "p2")), snapshots, [page])).toBeNull();
  });
});
