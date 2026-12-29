// @vitest-environment happy-dom
import type { ParentMessage } from "@pinpoint/live-overlay/protocol";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Comment } from "@/lib/store/types";
import type { LiveFrame, LiveTrack } from "./use-live-frame";
import {
  RESIZE_FALLBACK_MS,
  useLiveTracking,
  type LiveTracking,
  type MarkersMessage,
} from "./use-live-tracking";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let tracking: LiveTracking;
let posted: ParentMessage[];
let listener: ((message: LiveTrack) => void) | null;

/** The parts of the live session the tracking uses: its post and its pin messages. */
const frame = {
  post: (message: ParentMessage) => {
    posted.push(message);
    return true;
  },
  frameOf: () => document.querySelector("iframe"),
  listenPins: (listen: (message: LiveTrack) => void) => {
    listener = listen;
    return () => {
      listener = null;
    };
  },
} as unknown as LiveFrame;

function Harness({
  width,
  onTracking,
}: {
  width: number;
  onTracking: (next: LiveTracking) => void;
}) {
  onTracking(useLiveTracking({ frame, width }));
  return null;
}

function render(width = 1440) {
  const onTracking = (next: LiveTracking) => {
    tracking = next;
  };
  act(() => root.render(createElement(Harness, { width, onTracking })));
}

function overlay(message: LiveTrack) {
  act(() => listener?.(message));
}

const VIEWPORT = { width: 1440, height: 900 };

const comment = (id: string): Comment => ({
  id,
  projectId: "p",
  x: 1,
  y: 1,
  body: id,
  author: "Ana",
  status: "active",
  createdAt: 1,
  updatedAt: 1,
  live: {
    route: "/",
    anchor: { selector: `#${id}`, xPct: 1, yPct: 1, viewportXPct: 1, viewportYPct: 1 },
    viewport: { width: 1440, height: 900 },
    breakpoint: "desktop",
  },
});

beforeEach(() => {
  posted = [];
  listener = null;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("useLiveTracking", () => {
  it("asks a ready overlay to track the stage's pins, once per change, and again on a new page", () => {
    render();
    act(() => tracking.track([comment("a")]));
    expect(posted).toEqual([]);
    overlay({ type: "ready" });
    expect(posted).toEqual([
      { type: "pins", pins: [{ id: "a", anchor: comment("a").live?.anchor }] },
    ]);
    act(() => tracking.track([comment("a")]));
    expect(posted).toHaveLength(1);
    act(() => tracking.track([comment("a"), comment("b")]));
    expect(posted).toHaveLength(2);
    overlay({ type: "navigating" });
    act(() => tracking.track([comment("c")]));
    expect(posted).toHaveLength(2);
    overlay({ type: "ready" });
    expect(posted.at(-1)).toEqual({
      type: "pins",
      pins: [{ id: "c", anchor: comment("c").live?.anchor }],
    });
  });

  it("keeps the last full report, and each pin's state (M4)", () => {
    render();
    overlay({ type: "pins", pins: [{ id: "a", x: 10, y: 20, state: "attached" }] });
    expect(tracking.reports.get("a")).toEqual({ id: "a", x: 10, y: 20, state: "attached" });
    expect(tracking.anchors.get("a")).toBe("attached");
  });

  it("sends the markers and the scale when they change, and again on a new page (D14)", () => {
    render();
    const markers: MarkersMessage = {
      type: "markers",
      markers: [
        { id: "a", number: "1", label: "Comment 1 by Ana", fill: "#e03b9d", ink: "#fdfdfd" },
      ],
      selected: null,
      expanded: null,
      hidden: false,
    };
    act(() => {
      tracking.mark(markers);
      tracking.fit(0.5, VIEWPORT);
    });
    expect(posted).toEqual([]);
    overlay({ type: "ready" });
    expect(posted).toEqual([{ type: "pins", pins: [] }, markers, { type: "scale", scale: 0.5 }]);
    act(() => {
      tracking.mark({ ...markers });
      tracking.fit(0.5, VIEWPORT);
    });
    expect(posted).toHaveLength(3);
    act(() => tracking.mark({ ...markers, hidden: true }));
    expect(posted.at(-1)).toEqual({ ...markers, hidden: true });
    overlay({ type: "navigating" });
    overlay({ type: "ready" });
    expect(posted.slice(-2)).toEqual([
      { ...markers, hidden: true },
      { type: "scale", scale: 0.5 },
    ]);
  });

  it("hears a marker picked in the page, only for a pin it sent", () => {
    render();
    const picked: string[] = [];
    act(() => {
      tracking.onPick((id) => picked.push(id));
      tracking.track([comment("a")]);
    });
    overlay({ type: "pin-select", id: "a" });
    overlay({ type: "pin-select", id: "not-sent" });
    expect(picked).toEqual(["a"]);
  });

  it("forgets every report when the page goes, so no pin stays at its old spot (S15, D33)", () => {
    render();
    overlay({ type: "pins", pins: [{ id: "a", x: 10, y: 20, state: "attached" }] });
    overlay({ type: "navigating" });
    expect(tracking.reports.size).toBe(0);
  });

  it("fades the layer from a breakpoint change to the next report, or a short while (U12)", () => {
    vi.useFakeTimers();
    render(1440);
    expect(tracking.resizing).toBe(false);
    render(768);
    expect(tracking.resizing).toBe(true);
    overlay({ type: "pins", pins: [] });
    expect(tracking.resizing).toBe(false);
    render(390);
    expect(tracking.resizing).toBe(true);
    act(() => {
      vi.advanceTimersByTime(RESIZE_FALLBACK_MS);
    });
    expect(tracking.resizing).toBe(false);
  });

  it("hands focus back to a tracked pin's marker through the frame, and no other", () => {
    render();
    const iframe = document.createElement("iframe");
    container.append(iframe);
    overlay({ type: "ready" });
    act(() => tracking.track([comment("a")]));
    expect(tracking.focusPin("b")).toBe(false);
    expect(tracking.focusPin("a")).toBe(true);
    expect(document.activeElement).toBe(iframe);
    expect(posted.at(-1)).toEqual({ type: "focus-pin", id: "a" });
  });

  it("reveals a pin once it's tracked on a ready page, not before (U7)", () => {
    render();
    act(() => tracking.reveal("b"));
    overlay({ type: "ready" });
    expect(posted.some((message) => message.type === "reveal")).toBe(false);
    act(() => tracking.track([comment("a"), comment("b")]));
    expect(posted.at(-1)).toEqual({ type: "reveal", id: "b" });
    act(() => tracking.reveal("a"));
    expect(posted.at(-1)).toEqual({ type: "reveal", id: "a" });
  });

  it("keeps a revealed pin clear of what covers the frame's bottom (a docked composer)", () => {
    render();
    overlay({ type: "ready" });
    act(() => tracking.track([comment("a")]));
    act(() => tracking.reveal("a", 240));
    expect(posted.at(-1)).toEqual({ type: "reveal", id: "a", bottomInset: 240 });
  });

  it("tracks a draft's anchor with the pins, never as a marker that can be picked (U32)", () => {
    render();
    const picked: string[] = [];
    act(() => {
      tracking.onPick((id) => picked.push(id));
    });
    overlay({ type: "ready" });
    const draft = { id: "draft-1", anchor: comment("x").live!.anchor };
    act(() => tracking.track([comment("a")], draft));
    const sent = posted.at(-1) as Extract<ParentMessage, { type: "pins" }>;
    expect(sent.pins[0]).toEqual({ id: "a", anchor: comment("a").live!.anchor });
    expect(sent.pins[1]?.anchor).toEqual(draft.anchor);
    overlay({ type: "pin-select", id: sent.pins[1]!.id });
    overlay({ type: "pin-select", id: "a" });
    expect(picked).toEqual(["a"]);
  });

  it("never tells the page a draft's id: the frame knows it by one of its own, per placement", () => {
    render();
    overlay({ type: "ready" });
    act(() => tracking.fit(0.5, VIEWPORT));
    const anchor = comment("x").live!.anchor;
    const inFrame = () => (posted.at(-1) as Extract<ParentMessage, { type: "pins" }>).pins[0]!.id;
    act(() => tracking.track([], { id: "comment-to-be", anchor }));
    const first = inFrame();
    expect(first).toMatch(/^draft-/);
    expect(first).not.toContain("comment-to-be");

    // Its reports, its reveal and where it is now are the draft's, under the draft's id.
    overlay({ type: "pins", pins: [{ id: first, x: 720, y: 450, state: "attached" }] });
    expect(tracking.reports.get("comment-to-be")?.id).toBe("comment-to-be");
    expect(tracking.pointOf("comment-to-be")).toEqual({ x: 50, y: 50 });
    act(() => tracking.reveal("comment-to-be"));
    expect(posted.at(-1)).toEqual({ type: "reveal", id: first });

    // Placed again, it's another id to the page.
    act(() => tracking.track([], { id: "another", anchor }));
    expect(inFrame()).toMatch(/^draft-/);
    expect(inFrame()).not.toBe(first);
  });

  describe("once a draft is posted, its comment under the same id", () => {
    const saved = comment("a");
    const draft = { id: "a", anchor: saved.live!.anchor };
    const sentIds = () => {
      const last = posted.findLast((message) => message.type === "pins");
      return last?.type === "pins" ? last.pins.map((pin) => pin.id) : [];
    };

    /** The draft tracked on a ready page; the id the frame knows it by. */
    function trackDraft() {
      render();
      overlay({ type: "ready" });
      act(() => tracking.fit(0.5, VIEWPORT));
      act(() => tracking.track([], draft));
      return sentIds()[0]!;
    }

    it("reveals the comment by its own id, not the draft's gone one", () => {
      trackDraft();
      act(() => tracking.track([saved], draft));
      act(() => tracking.track([saved]));
      expect(sentIds()).toEqual(["a"]);
      act(() => tracking.reveal("a"));
      expect(posted.at(-1)).toEqual({ type: "reveal", id: "a" });
    });

    it("reveals it at once while the draft is still tracked beside it", () => {
      const inFrame = trackDraft();
      act(() => tracking.track([saved], draft));
      expect(sentIds()).toEqual(["a", inFrame]);
      act(() => tracking.reveal("a"));
      const last = posted.at(-1);
      expect(last?.type === "reveal" && sentIds().includes(last.id)).toBe(true);
    });

    it("keeps the comment's place through a late report that has only the draft's", () => {
      const inFrame = trackDraft();
      act(() => tracking.track([saved]));
      overlay({ type: "pins", pins: [{ id: inFrame, x: 720, y: 450, state: "attached" }] });
      expect([...tracking.reports.keys()]).toEqual(["a"]);
      expect(tracking.pointOf("a")).toEqual({ x: 50, y: 50 });
    });

    it("tracks a draft that comes back under a new id, and reveals it by that one", () => {
      const first = trackDraft();
      act(() => tracking.track([saved]));
      act(() => tracking.track([], draft));
      const [second] = sentIds();
      expect(second).toMatch(/^draft-/);
      expect(second).not.toBe(first);
      act(() => tracking.reveal("a"));
      expect(posted.at(-1)).toEqual({ type: "reveal", id: second });
    });
  });

  it("says where a drawn pin is now, in % of the frame, and nothing for one that isn't", () => {
    render();
    act(() => tracking.fit(0.5, VIEWPORT));
    overlay({
      type: "pins",
      pins: [
        { id: "a", x: 720, y: 450, state: "attached" },
        { id: "b", x: 0, y: 0, state: "missing" },
      ],
    });
    expect(tracking.pointOf("a")).toEqual({ x: 50, y: 50 });
    expect(tracking.pointOf("b")).toBeNull();
    expect(tracking.pointOf("c")).toBeNull();
    expect(tracking.frameViewport()).toEqual(VIEWPORT);
  });

  it("says a pin shows, or is out of view, only while it's drawn on its element (S12)", () => {
    render();
    act(() => tracking.fit(0.5, VIEWPORT));
    overlay({
      type: "pins",
      pins: [
        { id: "a", x: 720, y: 450, state: "occluded" },
        { id: "b", x: 720, y: 450, state: "missing" },
        { id: "c", x: 720, y: 2000, state: "attached" },
      ],
    });
    expect(tracking.shows("a")).toBe(true);
    expect(tracking.shows("b")).toBe(false);
    expect(tracking.shows("c")).toBe(false);
    expect(tracking.shows("d")).toBe(false);
    // Out of view is only for a drawn one: a missing or untracked pin has nowhere to scroll to.
    expect(["a", "b", "c", "d"].filter((id) => tracking.isOutOfView(id))).toEqual(["c"]);
  });
});
