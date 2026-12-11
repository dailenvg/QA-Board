import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Comment } from "@/lib/store/types";
import { PULL_WAIT_MS, type PullSource } from "./comment-link-wait";
import { LINK_MISSING, useCommentLink } from "./use-comment-link";

/** A minimal stand-in for React's hooks: refs persist, effects run on `render`, cleanups on `unmount`. */
const harness = vi.hoisted(() => ({
  refs: [] as { current: unknown }[],
  effects: [] as { run: () => void | (() => void); deps?: unknown[] }[],
  cleanups: [] as (() => void)[],
  mounted: new Set<number>(),
  cursor: 0,
  rerender: () => {},
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRef: (initial: unknown) => {
    harness.refs[harness.cursor] ??= { current: initial };
    return harness.refs[harness.cursor++];
  },
  useState: () => [0, () => harness.rerender()],
  useEffect: (run: () => void | (() => void), deps?: unknown[]) => {
    harness.effects.push({ run, deps });
  },
}));

type Options = Parameters<typeof useCommentLink>[0];
/** Called outside a component on purpose: the mocked hooks above stand in for React's. */
const runHook: (options: Options) => void = useCommentLink;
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
    ...calls,
  });
  const render = () => {
    harness.cursor = 0;
    harness.effects = [];
    runHook(options());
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
    with: (next: {
      comments?: Comment[];
      selectedId?: string | null;
      source?: PullSource;
      searched?: Comment[] | null;
    }) => {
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
