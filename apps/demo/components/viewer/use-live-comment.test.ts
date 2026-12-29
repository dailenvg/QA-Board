// @vitest-environment happy-dom
import type { ParentMessage } from "@pinpoint/live-overlay/protocol";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { CommentLive } from "@/lib/live/comment-live";
import type { LiveFrame, LivePlacing, LiveTrack } from "./use-live-frame";
import { CAPTURE_WAIT_MS, useLiveComment, type LiveComment } from "./use-live-comment";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ANCHOR = { selector: "#buy", xPct: 50, yPct: 50, viewportXPct: 30, viewportYPct: 40 };
const PLACED: LivePlacing = {
  type: "pin-placed",
  anchor: ANCHOR,
  route: "/pricing",
  viewport: { width: 1440, height: 900 },
};

let container: HTMLDivElement;
let root: Root;
let live: LiveComment;
let posted: ParentMessage[];
let accepts: boolean;
let pinsListener: ((message: LiveTrack) => void) | null;
let placingListener: ((message: LivePlacing) => void) | null;
let onPlaced: Mock<(placed: CommentLive) => void>;
let placedAgain: Mock<(placed: CommentLive) => void>;

/** The parts of the live session commenting uses: its post and the messages it hears. */
const frame = {
  post: (message: ParentMessage) => {
    posted.push(message);
    return accepts;
  },
  listenPins: (listen: (message: LiveTrack) => void) => {
    pinsListener = listen;
    return () => {
      pinsListener = null;
    };
  },
  listenPlacing: (listen: (message: LivePlacing) => void) => {
    placingListener = listen;
    return () => {
      placingListener = null;
    };
  },
} as unknown as LiveFrame;

function Harness({
  commenting,
  placing,
  onLive,
}: {
  commenting: boolean;
  placing: boolean;
  onLive: (next: LiveComment) => void;
}) {
  onLive(
    useLiveComment({
      frame,
      commenting,
      breakpoint: "tablet",
      route: "/pricing/",
      onPlaced,
      placingAgain: placing ? placedAgain : null,
    }),
  );
  return null;
}

/** `placing`: a live pin is being placed again (W47b). */
function render(commenting: boolean, placing = false) {
  const onLive = (next: LiveComment) => {
    live = next;
  };
  act(() => root.render(createElement(Harness, { commenting, placing, onLive })));
}

const modes = () => posted.filter((message) => message.type === "mode");

beforeEach(() => {
  posted = [];
  accepts = true;
  pinsListener = null;
  placingListener = null;
  onPlaced = vi.fn<(placed: CommentLive) => void>();
  placedAgain = vi.fn<(placed: CommentLive) => void>();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("useLiveComment: mode", () => {
  it("tells the overlay the mode as it changes, and again on each page's ready", () => {
    render(false);
    render(true);
    expect(modes()).toEqual([
      { type: "mode", mode: "browse" },
      { type: "mode", mode: "comment" },
    ]);
    act(() => pinsListener?.({ type: "ready" }));
    expect(modes().at(-1)).toEqual({ type: "mode", mode: "comment" });
  });
});

describe("useLiveComment: placing", () => {
  it("starts a draft where the page placed a pin, with the breakpoint, in Comment mode", () => {
    render(true);
    act(() => placingListener?.(PLACED));
    expect(onPlaced).toHaveBeenCalledWith({
      route: "/pricing",
      anchor: ANCHOR,
      viewport: { width: 1440, height: 900 },
      breakpoint: "tablet",
    });
  });

  it("ignores a pin-placed in Browse mode: the page can post one any time (§4.10)", () => {
    render(false);
    act(() => placingListener?.(PLACED));
    expect(onPlaced).not.toHaveBeenCalled();
  });

  it("ignores a pin-placed for a page that isn't the one on the stage now", () => {
    render(true);
    act(() => placingListener?.({ ...PLACED, route: "/checkout" }));
    expect(onPlaced).not.toHaveBeenCalled();
  });
});

describe("useLiveComment: placing a pin again (W47b, D18)", () => {
  it("lets the page take clicks in Browse while a pin is placed again, and back after", () => {
    render(false);
    render(false, true);
    render(false);
    expect(modes()).toEqual([
      { type: "mode", mode: "browse" },
      { type: "mode", mode: "comment" },
      { type: "mode", mode: "browse" },
    ]);
  });

  it("sends the pin placed to Place again, not to a draft, in either mode", () => {
    for (const commenting of [false, true]) {
      render(commenting, true);
      act(() => placingListener?.(PLACED));
    }
    expect(placedAgain).toHaveBeenCalledTimes(2);
    expect(placedAgain).toHaveBeenCalledWith(expect.objectContaining({ breakpoint: "tablet" }));
    expect(onPlaced).not.toHaveBeenCalled();
  });

  it("ignores a pin placed on another page while placing again", () => {
    render(false, true);
    act(() => placingListener?.({ ...PLACED, route: "/checkout" }));
    expect(placedAgain).not.toHaveBeenCalled();
  });
});

describe("useLiveComment: capture (D17, S18)", () => {
  /** The number the latest capture asked under. */
  const asked = () => (posted.at(-1) as { type: "capture"; id: number }).id;

  it("asks for the viewport and resolves with its bytes", async () => {
    render(true);
    const bytes = new Uint8Array([137, 80, 78, 71]);
    const pending = live.capture();
    expect(posted.at(-1)).toEqual({ type: "capture", id: asked() });
    act(() => placingListener?.({ type: "capture-result", id: asked(), bytes }));
    await expect(pending).resolves.toEqual({ bytes });
  });

  it("resolves with the reason when the capture failed", async () => {
    render(true);
    const pending = live.capture();
    const failed = { type: "capture-result", id: asked(), failed: true } as const;
    act(() => placingListener?.({ ...failed, reason: "blocked" }));
    await expect(pending).resolves.toEqual({ failed: "blocked" });
  });

  it("gives up on a capture that never comes", async () => {
    vi.useFakeTimers();
    render(true);
    const pending = live.capture();
    act(() => {
      vi.advanceTimersByTime(CAPTURE_WAIT_MS);
    });
    await expect(pending).resolves.toEqual({ failed: "timeout" });
  });

  it("never takes an earlier capture's late answer for the next one's", async () => {
    vi.useFakeTimers();
    render(true);
    const first = live.capture();
    const firstId = asked();
    act(() => {
      vi.advanceTimersByTime(CAPTURE_WAIT_MS);
    });
    await first;
    const second = live.capture();
    const late = new Uint8Array([1]);
    const own = new Uint8Array([2]);
    act(() => placingListener?.({ type: "capture-result", id: firstId, bytes: late }));
    act(() => placingListener?.({ type: "capture-result", id: asked(), bytes: own }));
    await expect(second).resolves.toEqual({ bytes: own });
  });

  it("fails at once with no frame to ask", async () => {
    render(true);
    accepts = false;
    await expect(live.capture()).resolves.toEqual({ failed: "other" });
  });
});
