import type { AnchorState } from "@pinpoint/live-overlay/protocol";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Breakpoint } from "@/lib/store/breakpoints";
import type { Comment, Project, Snapshot, SquintData } from "@/lib/store/types";
import type { PageScope } from "./PageFilter";
import { DEFAULT_VIEW } from "./priority-view";
import { surfaceKey } from "./surface";
import { useCommentScope } from "./use-comment-scope";
import type { ViewerPage } from "./use-viewer-page";

const project: Project = {
  id: "p",
  folderId: "f",
  name: "Site",
  source: { kind: "url", url: "https://example.com/" },
  createdAt: 1,
  updatedAt: 1,
};

const latest: Snapshot = {
  id: "snap",
  projectId: "p",
  width: 1440,
  height: 3000,
  createdAt: 1,
  blobKey: "snapshot:snap",
  sourceUrl: "https://example.com/",
};

const base = (id: string): Comment => ({
  id,
  projectId: "p",
  x: 10,
  y: 10,
  body: id,
  author: "Ana",
  status: "active",
  createdAt: 1,
  updatedAt: 1,
});

const onLive = (id: string, route: string, breakpoint: Breakpoint = "desktop"): Comment => ({
  ...base(id),
  live: {
    route,
    anchor: { selector: `#${id}`, xPct: 50, yPct: 50, viewportXPct: 10, viewportYPct: 10 },
    viewport: { width: 1440, height: 900 },
    breakpoint,
  },
});

const COMMENTS: Comment[] = [
  onLive("pricing", "/pricing"),
  onLive("pricing-slash", "/pricing/"),
  onLive("pricing-tablet", "/pricing", "tablet"),
  onLive("about", "/about"),
  { ...base("snapshot"), snapshotId: "snap" },
];

const NO_PAGES: ViewerPage = {
  page: null,
  number: 0,
  total: 0,
  selectPage: () => {},
  step: () => {},
};

interface Stage {
  route: string | null;
  breakpoint?: Breakpoint;
  pageScope?: PageScope;
  anchors?: ReadonlyMap<string, AnchorState>;
}

/** What the hook gives for the live site on `route` (null: the snapshot on the stage). */
function scopeOf({ route, breakpoint = "desktop", pageScope = "all", anchors = new Map() }: Stage) {
  const data: SquintData = {
    version: 3,
    folders: [],
    projects: [project],
    comments: COMMENTS,
    replies: [],
    snapshots: [latest],
    authorName: null,
  };
  const snapshots = new Map([[latest.id, latest]]);
  let result: ReturnType<typeof useCommentScope> | null = null;
  function Harness() {
    result = useCommentScope({
      data,
      project,
      comments: COMMENTS,
      order: new Map(COMMENTS.map((comment, index) => [comment.id, index])),
      website: true,
      pages: NO_PAGES,
      snapshots,
      breakpoint,
      latestOf: (at) => (at === "desktop" ? latest : null),
      breakpointScope: "breakpoint",
      pageScope,
      commentView: DEFAULT_VIEW,
      tab: "active",
      stageKey:
        route === null
          ? surfaceKey({ kind: "snapshot", snapshot: latest })
          : surfaceKey({ kind: "live", route }),
      repliesByComment: new Map(),
      needle: "",
      liveOn: true,
      liveRoute: route,
      anchors,
    });
    return null;
  }
  renderToString(createElement(Harness));
  if (!result) throw new Error("The harness didn't render.");
  return result as ReturnType<typeof useCommentScope>;
}

const ids = (comments: readonly Comment[]) => comments.map((comment) => comment.id);

describe("useCommentScope on the live site", () => {
  it("pins the page's comments at the breakpoint on the stage, nothing else", () => {
    expect(ids(scopeOf({ route: "/pricing" }).pins)).toEqual(["pricing", "pricing-slash"]);
    expect(ids(scopeOf({ route: "/pricing", breakpoint: "tablet" }).pins)).toEqual([
      "pricing-tablet",
    ]);
    expect(ids(scopeOf({ route: "/about" }).pins)).toEqual(["about"]);
    expect(ids(scopeOf({ route: "/team" }).pins)).toEqual([]);
  });

  it("pins only the snapshot's comments while the snapshot is on the stage", () => {
    expect(ids(scopeOf({ route: null }).pins)).toEqual(["snapshot"]);
  });

  it("offers This page / All pages for the live site's pages, and This page keeps the page's own (U4)", () => {
    const all = scopeOf({ route: "/pricing" });
    expect(all.pageFilter).toEqual({ spoken: "/pricing", title: "/pricing" });
    expect(ids(all.listed)).toEqual(["pricing", "pricing-slash", "about", "snapshot"]);
    const page = scopeOf({ route: "/pricing", pageScope: "page" });
    expect(ids(page.listed)).toEqual(["pricing", "pricing-slash"]);
    // The snapshot on the stage has no live page to scope to.
    expect(scopeOf({ route: null, pageScope: "page" }).pageFilter).toBeNull();
  });

  it("gives each card the chip for what's on the stage (M7)", () => {
    const anchors = new Map<string, AnchorState>([
      ["pricing", "missing"],
      ["pricing-slash", "hidden"],
    ]);
    const { placements } = scopeOf({ route: "/pricing", anchors });
    expect(placements.get("pricing")).toEqual({ kind: "not-found" });
    expect(placements.get("pricing-slash")).toEqual({ kind: "hidden" });
    expect(placements.get("about")).toEqual({ kind: "route", route: "/about" });
    expect(placements.get("snapshot")).toEqual({ kind: "snapshot" });
    expect(scopeOf({ route: null }).placements.get("snapshot")).toBeNull();
  });
});
