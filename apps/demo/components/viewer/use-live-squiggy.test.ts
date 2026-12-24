// @vitest-environment happy-dom
import type { AnchorState } from "@pinpoint/live-overlay/protocol";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Comment } from "@/lib/store/types";
import { LIVE } from "@/test/live-fixture";
import { livePinIds, useLiveSquiggy } from "./use-live-squiggy";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const signals = vi.hoisted(() => ({
  liveFallbackSignal: vi.fn((_reason: string) => true),
  livePinsLostSignal: vi.fn((_session: string, _route: string) => true),
}));
vi.mock("@/lib/squiggy/live-signals", () => signals);

type Options = Parameters<typeof useLiveSquiggy>[0];

let container: HTMLDivElement;
let root: Root;

function Harness(options: Options) {
  useLiveSquiggy(options);
  return null;
}

/** A comment placed on the live site at `route`, at the fixture's breakpoint (tablet). */
const onLive = (id: string, route: string, change: Partial<Comment> = {}): Comment => ({
  id,
  projectId: "p1",
  x: 30,
  y: 40,
  body: id,
  author: "Ana",
  status: "active",
  createdAt: 1,
  updatedAt: 1,
  live: { ...LIVE, route },
  ...change,
});

const COMMENTS = ["c1", "c2", "c3"].map((id) => onLive(id, "/pricing")).concat(onLive("a1", "/a"));

const BASE: Options = {
  projectId: "p1",
  session: "p1",
  fallback: null,
  route: "/pricing",
  breakpoint: "tablet",
  comments: COMMENTS,
  anchors: new Map(),
};

function render(change: Partial<Options>) {
  act(() => root.render(createElement(Harness, { ...BASE, ...change })));
}

const states = (entries: Array<[string, AnchorState]>) => new Map(entries);

beforeEach(() => {
  signals.liveFallbackSignal.mockClear();
  signals.livePinsLostSignal.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("useLiveSquiggy (D28)", () => {
  it("tells of a fallback the person can see, by its reason", () => {
    render({});
    expect(signals.liveFallbackSignal).not.toHaveBeenCalled();
    render({ fallback: "timeout" });
    expect(signals.liveFallbackSignal).toHaveBeenCalledWith("timeout");
  });

  it("tells of a missing pin on the page on the stage, never a hidden or covered one", () => {
    render({
      anchors: states([
        ["c1", "hidden"],
        ["c2", "occluded"],
        ["c3", "attached"],
      ]),
    });
    expect(signals.livePinsLostSignal).not.toHaveBeenCalled();
    render({ anchors: states([["c1", "missing"]]) });
    expect(signals.livePinsLostSignal).toHaveBeenCalledWith("p1", "/pricing");
  });

  it("tells it once per page of the session it's keyed by: a guest's link, not its project", () => {
    render({ session: "link:abc", anchors: states([["c1", "missing"]]) });
    expect(signals.livePinsLostSignal).toHaveBeenCalledWith("link:abc", "/pricing");
  });

  it("leaves out the draft's pin, which isn't a comment yet, and a page off the stage", () => {
    render({ anchors: states([["draft", "missing"]]) });
    render({ anchors: states([["c1", "missing"]]), route: null });
    expect(signals.livePinsLostSignal).not.toHaveBeenCalled();
  });

  it("never blames the new page for the last one's report, after a page change in the site", () => {
    // /a's pin went missing, and was told of there.
    const fromA = states([["a1", "missing"]]);
    render({ route: "/a", anchors: fromA });
    expect(signals.livePinsLostSignal).toHaveBeenCalledWith("p1", "/a");
    signals.livePinsLostSignal.mockClear();
    // The site pushed /pricing: its pins are tracked, /a's report stays until the site answers.
    render({ route: "/pricing", anchors: fromA });
    expect(signals.livePinsLostSignal).not.toHaveBeenCalled();
    render({ route: "/pricing", anchors: states([["c2", "missing"]]) });
    expect(signals.livePinsLostSignal).toHaveBeenCalledWith("p1", "/pricing");
  });
});

describe("livePinIds", () => {
  it("takes the project's comments placed on the page, however its route is written", () => {
    expect([...livePinIds(COMMENTS, "p1", "/pricing/?utm_source=x", "tablet")]).toEqual([
      "c1",
      "c2",
      "c3",
    ]);
  });

  it("leaves out another breakpoint's, another project's, and any not on the live site", () => {
    const others = [
      onLive("phone", "/pricing", { live: { ...LIVE, route: "/pricing", breakpoint: "mobile" } }),
      onLive("elsewhere", "/pricing", { projectId: "p2" }),
      onLive("snapshot", "/pricing", { live: undefined }),
    ];
    expect(livePinIds(others, "p1", "/pricing", "tablet").size).toBe(0);
  });
});
