import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMMENT_SEARCH_ANNOUNCE_MS, useSettledAnnouncement } from "./use-comment-search";

/**
 * A minimal stand-in for React's state and effects: state persists across renders, and an
 * effect runs after a render when its deps change, its previous cleanup first.
 */
const harness = vi.hoisted(() => ({
  states: [] as unknown[],
  effects: [] as { deps: unknown[]; cleanup?: () => void }[],
  pending: [] as (() => void)[],
  stateCursor: 0,
  effectCursor: 0,
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useState: (initial: unknown) => {
    const index = harness.stateCursor++;
    if (!(index in harness.states)) harness.states[index] = initial;
    const set = (next: unknown) => {
      harness.states[index] = next;
    };
    return [harness.states[index], set];
  },
  useEffect: (run: () => void | (() => void), deps: unknown[]) => {
    const index = harness.effectCursor++;
    const previous = harness.effects[index];
    if (previous && deps.every((dep, at) => Object.is(dep, previous.deps[at]))) return;
    harness.pending.push(() => {
      previous?.cleanup?.();
      harness.effects[index] = { deps, cleanup: run() ?? undefined };
    });
  },
}));

/** Called outside a component on purpose: the mocked hooks above stand in for React's. */
const runHook: (line: string) => string = useSettledAnnouncement;

/** Renders the hook with `line`, runs its effects, and returns what it reads out. */
function render(line: string): string {
  harness.stateCursor = 0;
  harness.effectCursor = 0;
  const spoken = runHook(line);
  for (const effect of harness.pending.splice(0)) effect();
  return spoken;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  harness.states = [];
  harness.effects = [];
  harness.pending = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useSettledAnnouncement", () => {
  it("reads a new count out only once the list has held still", () => {
    expect(render("")).toBe("");
    expect(render("2 comments match")).toBe("");
    vi.advanceTimersByTime(200);
    expect(render("2 comments match")).toBe("");
    vi.advanceTimersByTime(COMMENT_SEARCH_ANNOUNCE_MS - 200);
    expect(render("2 comments match")).toBe("2 comments match");
  });

  it("skips the counts typing passes through, so only the last one is heard", () => {
    render("");
    render("3 comments match");
    vi.advanceTimersByTime(COMMENT_SEARCH_ANNOUNCE_MS - 100);
    expect(render("1 comment matches")).toBe("");
    vi.advanceTimersByTime(COMMENT_SEARCH_ANNOUNCE_MS - 100);
    expect(render("1 comment matches")).toBe("");
    vi.advanceTimersByTime(100);
    expect(render("1 comment matches")).toBe("1 comment matches");
  });
});
