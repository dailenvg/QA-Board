import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Comment } from "@/lib/store/types";
import { LIVE } from "@/test/live-fixture";
import { LIVE_LINK_WAIT_MS, type LiveLanding } from "./comment-link-plan";
import { PULL_WAIT_MS, type PullSource } from "./comment-link-wait";
import { LINK_MISSING, linkOpening, useCommentLink } from "./use-comment-link";

/** A minimal stand-in for React's hooks: refs persist, effects run on `render`, cleanups on `unmount`. */
const harness = vi.hoisted(() => ({
  refs: [] as { current: unknown }[],
  states: [] as unknown[],
  effects: [] as { run: () => void | (() => void); deps?: unknown[] }[],
  cleanups: [] as (() => void)[],
  mounted: new Set<number>(),
  cursor: 0,
  stateCursor: 0,
  rerender: () => {},
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRef: (initial: unknown) => {
    harness.refs[harness.cursor] ??= { current: initial };
    return harness.refs[harness.cursor++];
  },
  useState: (initial: unknown) => {
    const index = harness.stateCursor++;
    if (!(index in harness.states)) harness.states[index] = initial;
    const set = (next: unknown) => {
      const value =
        typeof next === "function"
          ? (next as (old: unknown) => unknown)(harness.states[index])
          : next;
      if (Object.is(value, harness.states[index])) return;
      harness.states[index] = value;
      harness.rerender();
    };
    return [harness.states[index], set];
  },
  useEffect: (run: () => void | (() => void), deps?: unknown[]) => {
    harness.effects.push({ run, deps });
  },
}));

type Options = Parameters<typeof useCommentLink>[0];
/** Called outside a component on purpose: the mocked hooks above stand in for React's. */
const runHook: (options: Options) => string = useCommentLink;
type Status = ReturnType<PullSource["status"]>;

function comment(id: string): Comment {
  return {
    id,
    projectId: "p1",
    x: 10,
    y: 20,
    body: "Words",
    author: "Ana",
    status: "active",
    createdAt: 1,
    updatedAt: 1,
    pageId: "page-1",
  };
}

function fakeSource() {
  let status: Status = { phase: "idle", pullHeld: false, pulledAt: null };
  const listeners = new Set<() => void>();
  const source: PullSource = {
    status: () => status,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const set = (change: Partial<Status>) => {
    status = { ...status, ...change };
    for (const listener of [...listeners]) listener();
  };
  return { source, set, listeners };
}

function setup(address: string) {
  const replaceState = vi.fn();
  vi.stubGlobal("window", {
    location: { href: `https://squint.test${address}` },
    history: { state: null, replaceState },
  });
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  vi.stubGlobal("document", { querySelector: () => ({}) });
  const calls = { toast: vi.fn(), widen: vi.fn(), select: vi.fn(), open: vi.fn() };
  let comments: Comment[] = [];
  let selectedId: string | null = null;
  let pullSource: PullSource | null = null;
  let searched: Comment[] | null = null;
  let live: Options["live"] = null;
  let said = "";
  const options = (): Options => ({
    comments,
    view: {
      tab: "active",
      filter: "all",
      reaction: "any",
      draftSurfaceKey: null,
      scoped: comments,
      searched,
      peopleShown: null,
    },
    selectedId,
    missing: LINK_MISSING.team,
    pullSource,
    live,
    numberOf: (id) => (id === "on-live" ? "4" : "1"),
    ...calls,
  });
  const render = () => {
    harness.cursor = 0;
    harness.stateCursor = 0;
    harness.effects = [];
    said = runHook(options());
    for (const [index, effect] of harness.effects.entries()) {
      if (effect.deps && harness.mounted.has(index)) continue;
      harness.mounted.add(index);
      const cleanup = effect.run();
      if (cleanup) harness.cleanups.push(cleanup);
    }
  };
  harness.rerender = render;
  return {
    calls,
    replaceState,
    render,
    /** What the hook said last (W58), empty for nothing. */
    said: () => said,
    with: (next: {
      comments?: Comment[];
      selectedId?: string | null;
      source?: PullSource;
      searched?: Comment[] | null;
      live?: Options["live"];
    }) => {
      live = next.live === undefined ? live : next.live;
      comments = next.comments ?? comments;
      searched = next.searched === undefined ? searched : next.searched;
      selectedId = next.selectedId === undefined ? selectedId : next.selectedId;
      pullSource = next.source ?? pullSource;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  harness.refs = [];
  harness.states = [];
  harness.cleanups = [];
  harness.mounted = new Set();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useCommentLink waiting for the first pull", () => {
  it("opens a comment already in the store at once, without a wait", () => {
    const { source, listeners } = fakeSource();
    const view = setup("/p/p1?comment=here");
    view.with({ comments: [comment("here")], source });
    view.render();
    expect(view.calls.select).toHaveBeenCalledWith("here", false);
    expect(view.calls.toast).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });

  it("decides at the first render when there is nothing to wait for", () => {
    const view = setup("/p/p1?comment=gone");
    view.with({ comments: [comment("other")] });
    view.render();
    expect(view.calls.toast).toHaveBeenCalledWith(
      expect.objectContaining({ message: LINK_MISSING.team }),
    );
  });

  it("waits, leaves the address at once, and opens the comment the pull brings", () => {
    const { source, set } = fakeSource();
    const view = setup("/p/p1?comment=late");
    view.with({ comments: [], source });
    view.render();
    expect(view.replaceState).toHaveBeenCalledTimes(1);
    expect(view.calls.toast).not.toHaveBeenCalled();
    expect(view.calls.select).not.toHaveBeenCalled();

    view.with({ comments: [comment("late")] });
    set({ pulledAt: 5 });
    expect(view.calls.select).toHaveBeenCalledWith("late", false);
    expect(view.calls.widen).toHaveBeenCalled();
    expect(view.calls.toast).not.toHaveBeenCalled();
  });

  it.each([
    ["held", { pullHeld: true }],
    ["an error", { phase: "error" }],
    ["a gone link", { phase: "gone" }],
  ] as const)(
    "says the comment is missing once the pull is %s and it's still not there",
    (_n, change) => {
      const { source, set } = fakeSource();
      const view = setup("/p/p1?comment=late");
      view.with({ source });
      view.render();
      set(change);
      expect(view.calls.toast).toHaveBeenCalledTimes(1);
    },
  );

  it("opens the comment a held pull still delivered", () => {
    const { source, set } = fakeSource();
    const view = setup("/p/p1?comment=late");
    view.with({ source });
    view.render();
    view.with({ comments: [comment("late")] });
    set({ pullHeld: true });
    expect(view.calls.select).toHaveBeenCalledWith("late", false);
    expect(view.calls.toast).not.toHaveBeenCalled();
  });

  it("says the comment is missing after the cap when no pull answers", () => {
    const { source } = fakeSource();
    const view = setup("/p/p1?comment=late");
    view.with({ source });
    view.render();
    vi.advanceTimersByTime(PULL_WAIT_MS - 1);
    expect(view.calls.toast).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(view.calls.toast).toHaveBeenCalledTimes(1);
  });

  it("is cancelled by selecting something else: no late open, no late toast", () => {
    const { source, set } = fakeSource();
    const view = setup("/p/p1?comment=late");
    view.with({ source });
    view.render();
    view.with({ selectedId: "another" });
    view.render();
    view.with({ comments: [comment("late")] });
    set({ pulledAt: 5 });
    vi.advanceTimersByTime(PULL_WAIT_MS * 2);
    expect(view.calls.select).not.toHaveBeenCalled();
    expect(view.calls.toast).not.toHaveBeenCalled();
  });

  it("cleans up its timer and subscription on unmount", () => {
    const { source, listeners, set } = fakeSource();
    const view = setup("/p/p1?comment=late");
    view.with({ source });
    view.render();
    expect(listeners.size).toBe(1);
    for (const cleanup of harness.cleanups) cleanup();
    expect(listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    set({ pulledAt: 5 });
    expect(view.calls.toast).not.toHaveBeenCalled();
  });
});

describe("useCommentLink and the panel's search", () => {
  it("clears a search that hides the linked comment, then selects it", () => {
    const view = setup("/p/p1?comment=here");
    view.with({ comments: [comment("here"), comment("other")], searched: [comment("other")] });
    view.render();
    expect(view.calls.widen).toHaveBeenCalledWith(
      expect.objectContaining({ id: "here", clearSearch: true }),
    );
    expect(view.calls.select).toHaveBeenCalledWith("here", false);
  });

  it("leaves a search that already shows the linked comment", () => {
    const view = setup("/p/p1?comment=here");
    view.with({ comments: [comment("here")], searched: [comment("here")] });
    view.render();
    expect(view.calls.widen).toHaveBeenCalledWith(
      expect.objectContaining({ id: "here", clearSearch: false }),
    );
  });

  it("clears a search typed while it waited for the pull", () => {
    const { source, set } = fakeSource();
    const view = setup("/p/p1?comment=late");
    view.with({ comments: [], source });
    view.render();
    view.with({ comments: [comment("late")], searched: [] });
    set({ pulledAt: 5 });
    expect(view.calls.widen).toHaveBeenCalledWith(
      expect.objectContaining({ id: "late", clearSearch: true }),
    );
    expect(view.calls.select).toHaveBeenCalledWith("late", false);
  });
});

describe("useCommentLink and a comment on the live site (S12)", () => {
  const onLive: Comment = { ...comment("on-live"), pageId: undefined, live: LIVE };
  const { route } = LIVE;
  /** The live site, available or not, with the comment's pin shown or not, landed or not. */
  const site = (available: boolean, shown = false, landing: LiveLanding | null = null) => ({
    available,
    pinShown: (id: string) => shown && id === "on-live",
    landing,
  });

  /** Follows the link to the live comment with the live site as `available` says. */
  function open(available = true) {
    const view = setup("/p/p1?comment=on-live");
    view.with({ comments: [onLive], live: site(available) });
    view.render();
    return view;
  }

  it("selects its card, which takes the site to its page, and says it's on its way", () => {
    const view = open();
    expect(view.calls.select).toHaveBeenCalledWith("on-live", false);
    expect(view.said()).toBe(linkOpening("4"));
    expect(view.said()).toBe("Opening comment 4…");
  });

  it("opens its popover once its pin shows on its element, and says no more", () => {
    const view = open();
    view.with({ selectedId: "on-live" });
    view.render();
    expect(view.calls.open).not.toHaveBeenCalled();
    view.with({ live: site(true, true) });
    view.render();
    expect(view.calls.open).toHaveBeenCalledWith("on-live");
    expect(view.said()).toBe("");
  });

  it("waits for the card's selection before it opens a pin that shows at once", () => {
    const view = open();
    view.with({ live: site(true, true) });
    view.render();
    expect(view.calls.open).not.toHaveBeenCalled();
    view.with({ selectedId: "on-live" });
    view.render();
    expect(view.calls.open).toHaveBeenCalledWith("on-live");
  });

  it("leaves the card and its chip after 8 s without the pin, on the comment's page", () => {
    const view = open();
    view.with({ selectedId: "on-live", live: site(true, false, { asked: route, landed: route }) });
    view.render();
    vi.advanceTimersByTime(LIVE_LINK_WAIT_MS - 1);
    expect(view.said()).toBe(linkOpening("4"));
    vi.advanceTimersByTime(1);
    expect(view.said()).toBe("");
    expect(view.calls.select).toHaveBeenCalledTimes(1);
    view.with({ live: site(true, true) });
    view.render();
    expect(view.calls.open).not.toHaveBeenCalled();
  });

  it("leaves the card and its chip at once when the site redirected away from its page", () => {
    const view = open();
    view.with({ selectedId: "on-live" });
    view.render();
    expect(view.said()).toBe(linkOpening("4"));
    view.with({ live: site(true, false, { asked: route, landed: "/moved" }) });
    view.render();
    expect(view.said()).toBe("");
    expect(vi.getTimerCount()).toBe(0);
    expect(view.calls.select).toHaveBeenCalledTimes(1);
    expect(view.calls.open).not.toHaveBeenCalled();
  });

  it("goes straight to the card and its chip with the live site unavailable", () => {
    const view = open(false);
    expect(view.calls.select).toHaveBeenCalledWith("on-live", false);
    expect(view.said()).toBe("");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops waiting when the live site falls back meanwhile", () => {
    const view = open();
    view.with({ selectedId: "on-live", live: site(false) });
    view.render();
    expect(view.said()).toBe("");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is cancelled by selecting something else, and says no more", () => {
    const view = open();
    view.with({ selectedId: "on-live" });
    view.render();
    view.with({ selectedId: "another" });
    view.render();
    expect(view.said()).toBe("");
    view.with({ live: site(true, true) });
    view.render();
    expect(view.calls.open).not.toHaveBeenCalled();
  });

  it("drops its timer on unmount", () => {
    const view = open();
    view.with({ selectedId: "on-live" });
    view.render();
    expect(vi.getTimerCount()).toBe(1);
    for (const cleanup of harness.cleanups) cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });
});
