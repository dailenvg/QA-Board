// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Comment } from "@/lib/store/types";
import { commentSurfaceKey } from "./surface";
import type { useViewerPage } from "./use-viewer-page";
import { useViewerSelection } from "./use-viewer-selection";
import type { useViewerSurface } from "./use-viewer-surface";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SNAPSHOT_COMMENT: Comment = {
  id: "c1",
  projectId: "p",
  snapshotId: "s1",
  x: 10,
  y: 20,
  body: "b",
  author: "Ana",
  status: "active",
  createdAt: 1,
  updatedAt: 1,
};
const { snapshotId: _snapshotId, ...unplaced } = SNAPSHOT_COMMENT;
const LIVE_COMMENT: Comment = {
  ...unplaced,
  live: {
    route: "/",
    anchor: { selector: "#buy", xPct: 1, yPct: 1, viewportXPct: 1, viewportYPct: 1 },
    viewport: { width: 1440, height: 900 },
    breakpoint: "desktop",
  },
};

let container: HTMLDivElement;
let root: Root;
let selection: ReturnType<typeof useViewerSelection>;
let revealLive: Mock<(id: string) => void>;

interface HarnessProps {
  comment: Comment;
  outOfView: boolean;
  onSelection: (next: ReturnType<typeof useViewerSelection>) => void;
}

function Harness({ comment, outOfView, onSelection }: HarnessProps) {
  onSelection(
    useViewerSelection({
      comments: [comment],
      pages: { page: undefined } as unknown as ReturnType<typeof useViewerPage>,
      view: { showSurfaceOf: vi.fn() } as unknown as ReturnType<typeof useViewerSurface>,
      stageKey: commentSurfaceKey(comment),
      docked: false,
      setSheetOpen: vi.fn(),
      setTab: vi.fn(),
      reduce: null,
      listRef: { current: null },
      stageVersion: 0,
      pendCanvasFocus: vi.fn(),
      returnFocusToCanvas: vi.fn(),
      revealLive,
      focusLivePin: () => true,
      livePinOutOfView: () => outOfView,
    }),
  );
  return null;
}

/** The comment selected, as posting it leaves it, then its card pressed. */
function pressSelectedCard(comment: Comment, outOfView: boolean) {
  const onSelection = (next: ReturnType<typeof useViewerSelection>) => {
    selection = next;
  };
  act(() => root.render(createElement(Harness, { comment, outOfView, onSelection })));
  act(() => selection.setSelectedId(comment.id));
  act(() => selection.select(comment.id, "card"));
}

beforeEach(() => {
  revealLive = vi.fn<(id: string) => void>();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("pressing the selected comment's card", () => {
  it("keeps a live comment selected and scrolls to its pin while that's out of view", () => {
    pressSelectedCard(LIVE_COMMENT, true);
    expect(selection.selectedId).toBe("c1");
    expect(revealLive).toHaveBeenCalledExactlyOnceWith("c1");
  });

  it("deselects a live comment whose pin is in view, missing or hidden", () => {
    pressSelectedCard(LIVE_COMMENT, false);
    expect(selection.selectedId).toBeNull();
    expect(revealLive).not.toHaveBeenCalled();
  });

  it("deselects a snapshot's comment, whatever the live site last said", () => {
    pressSelectedCard(SNAPSHOT_COMMENT, true);
    expect(selection.selectedId).toBeNull();
    expect(revealLive).not.toHaveBeenCalled();
  });
});
