import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../store/types";
import { useShareSync } from "./use-share-sync";

/** A minimal stand-in for React's hooks: effects run on `render` when their deps change, cleanups first. */
const harness = vi.hoisted(() => ({
  effects: [] as { run: () => void | (() => void); deps?: unknown[] }[],
  previous: [] as { deps?: unknown[]; cleanup?: void | (() => void) }[],
  workspace: "loading",
  pullNow: vi.fn(() => Promise.resolve()),
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useEffect: (run: () => void | (() => void), deps?: unknown[]) => {
    harness.effects.push({ run, deps });
  },
  useSyncExternalStore: <T>(_subscribe: unknown, getSnapshot: () => T) => getSnapshot(),
}));

vi.mock("../store/store", () => ({
  subscribe: () => () => {},
  getSnapshot: () => ({ status: harness.workspace }),
}));

vi.mock("./owner-sync", () => ({
  pullNow: harness.pullNow,
  pushNow: vi.fn(() => Promise.resolve("done")),
  subscribeSync: () => () => {},
  syncStatus: () => ({}),
}));

const project = { id: "p1", share: { token: "t" } } as Project;

/** Called outside a component on purpose: the mocked hooks above stand in for React's. */
const runHook: (project: Project, payload: string | null) => unknown = useShareSync;

function render() {
  harness.effects = [];
  runHook(project, "{}");
  for (const [index, { run, deps }] of harness.effects.entries()) {
    const before = harness.previous[index];
    const same = before?.deps && deps && before.deps.every((dep, at) => Object.is(dep, deps[at]));
    if (same) continue;
    if (typeof before?.cleanup === "function") before.cleanup();
    harness.previous[index] = { deps, cleanup: run() };
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  harness.previous = [];
  harness.workspace = "loading";
  harness.pullNow.mockClear();
  vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal("document", {
    visibilityState: "visible",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useShareSync's pull on open", () => {
  it("waits for the workspace to load, pulls once when it has, and not again on a re-render", () => {
    render();
    expect(harness.pullNow).not.toHaveBeenCalled();

    harness.workspace = "ready";
    render();
    expect(harness.pullNow).toHaveBeenCalledTimes(1);
    expect(harness.pullNow).toHaveBeenCalledWith("p1");

    render();
    expect(harness.pullNow).toHaveBeenCalledTimes(1);
  });

  it("pulls at once when the workspace has already loaded", () => {
    harness.workspace = "ready";
    render();
    expect(harness.pullNow).toHaveBeenCalledTimes(1);
  });
});
