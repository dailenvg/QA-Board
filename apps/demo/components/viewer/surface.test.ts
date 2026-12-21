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

  it("shows the live site in Browse only when it was picked and can show", () => {
    expect(stageSurface(URL_STAGE, "browse", null, latest, live("live", true))).toEqual({
      kind: "live",
      route: "/pricing",
    });
    expect(surfaceKey(stageSurface(URL_STAGE, "browse", null, latest, live("live", true)))).toBe(
      "live",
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

  it("keeps Comment mode on the snapshot until live pins can be placed (D50)", () => {
    expect(stageSurface(URL_STAGE, "comment", null, latest, live("live", true))).toEqual({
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

  it("lists legacy frame pins only with live websites on, and never puts live pins anywhere yet", () => {
    expect(placementOf(comment(), "url", snapshots, "new", true)).toEqual({
      kind: "frame",
      listOnly: true,
    });
    const placedLive: Comment = {
      ...comment(),
      live: {
        route: "/pricing",
        anchor: {
          selector: "#buy",
          xPct: 50,
          yPct: 50,
          viewportXPct: 10,
          viewportYPct: 10,
        },
        viewport: { width: 1440, height: 900 },
        breakpoint: "desktop",
      },
    };
    expect(placementOf(placedLive, "url", snapshots, "new", true)).toBeNull();
    expect(commentSurfaceKey(placedLive)).toBe("live:/pricing");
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
