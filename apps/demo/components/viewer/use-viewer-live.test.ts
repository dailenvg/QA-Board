// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import { liveFallbackReason, liveNoticeLine, useViewerLive } from "./use-viewer-live";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let ids = 0;
let container: HTMLDivElement;
let root: Root | null;

interface HarnessProps {
  scope: string;
  backend: ViewerBackend;
  /** Live websites are on (the workspace's flag, or a guest's link's `live`). */
  on: boolean;
  guest: boolean;
}

function Harness({ scope, backend, on, guest }: HarnessProps) {
  const live = useViewerLive({ projectId: scope, on, scope, guest, backend, toast: () => {} });
  return createElement("span", {
    "data-pick": live.pick,
    "data-applies": String(live.state !== null),
  });
}

/** The server's render of the harness, hydrated as the viewer would be, with what React reported. */
async function hydrate(scope: string, liveTicket = vi.fn(), { on = true, guest = false } = {}) {
  const backend = { liveTicket } as unknown as ViewerBackend;
  const element = createElement(Harness, { scope, backend, on, guest });
  container.innerHTML = renderToString(element);
  const serverPick = container.querySelector("span")?.dataset.pick;
  const errors: unknown[] = [];
  await act(async () => {
    root = hydrateRoot(container, element, { onRecoverableError: (error) => errors.push(error) });
    await Promise.resolve();
  });
  return { serverPick, errors, pick: container.querySelector("span")?.dataset.pick };
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = null;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  localStorage.clear();
});

describe("useViewerLive", () => {
  it("hydrates on Live site, then takes a remembered Snapshot pick without minting", async () => {
    const scope = `p-hydrate-${(ids += 1)}`;
    localStorage.setItem(`squint:viewer-surface:${scope}`, "snapshot");
    const liveTicket = vi.fn();
    const result = await hydrate(scope, liveTicket);
    expect(result.serverPick).toBe("live");
    expect(result.errors).toEqual([]);
    expect(result.pick).toBe("snapshot");
    expect(liveTicket).not.toHaveBeenCalled();
  });

  it("mints after hydration when nothing was remembered", async () => {
    const scope = `p-hydrate-${(ids += 1)}`;
    const liveTicket = vi.fn(() => new Promise(() => {}));
    const result = await hydrate(scope, liveTicket);
    expect(result.errors).toEqual([]);
    expect(result.pick).toBe("live");
    expect(liveTicket).toHaveBeenCalledTimes(1);
  });

  it("never asks for a guest's session when the link doesn't offer the live site (F8)", async () => {
    const scope = `share:hydrate-${(ids += 1)}`;
    const liveTicket = vi.fn(() => new Promise(() => {}));
    await hydrate(scope, liveTicket, { on: false, guest: true });
    expect(liveTicket).not.toHaveBeenCalled();
    expect(container.querySelector("span")?.dataset.applies).toBe("false");
  });

  it("asks for a guest's session when the link offers it", async () => {
    const scope = `share:hydrate-${(ids += 1)}`;
    const liveTicket = vi.fn(() => new Promise(() => {}));
    await hydrate(scope, liveTicket, { on: true, guest: true });
    expect(liveTicket).toHaveBeenCalledTimes(1);
  });
});

describe("a card's surface for now (W36)", () => {
  let live: ReturnType<typeof useViewerLive>;

  type Live = ReturnType<typeof useViewerLive>;

  function Capture({ scope, onLive }: { scope: string; onLive: (next: Live) => void }) {
    const next = useViewerLive({
      projectId: scope,
      on: true,
      scope,
      guest: false,
      backend: { liveTicket: () => new Promise(() => {}) } as unknown as ViewerBackend,
      toast: () => {},
    });
    onLive(next);
    return null;
  }

  const onLive = (next: Live) => {
    live = next;
  };

  function mount() {
    const scope = `p-for-now-${(ids += 1)}`;
    act(() => {
      root = createRoot(container);
      root.render(createElement(Capture, { scope, onLive }));
    });
    return scope;
  }

  it("shows the snapshot for now, with Back to live site, and never remembers it", () => {
    const scope = mount();
    expect(live.pick).toBe("live");
    expect(live.backToLive).toBeNull();
    act(() => live.showForNow("snapshot"));
    expect(live.pick).toBe("snapshot");
    expect(localStorage.getItem(`squint:viewer-surface:${scope}`)).toBeNull();
    act(() => live.backToLive?.());
    expect(live.pick).toBe("live");
    expect(live.backToLive).toBeNull();
  });

  it("gives way to a pick from the switch, which is remembered", () => {
    const scope = mount();
    act(() => live.showForNow("snapshot"));
    act(() => live.choose("live"));
    expect(live.pick).toBe("live");
    expect(live.backToLive).toBeNull();
    expect(localStorage.getItem(`squint:viewer-surface:${scope}`)).toBe("live");
  });

  it("shows the live site for now over a remembered Snapshot pick, with no Back to live site", () => {
    const scope = `p-for-now-${(ids += 1)}`;
    localStorage.setItem(`squint:viewer-surface:${scope}`, "snapshot");
    act(() => {
      root = createRoot(container);
      root.render(createElement(Capture, { scope, onLive }));
    });
    expect(live.pick).toBe("snapshot");
    act(() => live.showForNow("live"));
    expect(live.pick).toBe("live");
    expect(live.backToLive).toBeNull();
    // Use snapshot (W40, W60) puts the snapshot back, the for-now pick gone with it.
    act(() => live.chooseSnapshot());
    expect(live.pick).toBe("snapshot");
  });

  it("says nothing in the notice row while the stage shows a snapshot for now", () => {
    mount();
    act(() => live.showForNow("snapshot"));
    expect(liveNoticeLine(live)).toBeNull();
  });
});

describe("a card's page before the live site has loaded (S12)", () => {
  type Live = ReturnType<typeof useViewerLive>;
  let live: Live;
  let issue: () => void;
  const ORIGIN = "https://tabc.live.test";

  function Capture({ scope, backend }: { scope: string; backend: ViewerBackend }) {
    onLive(
      useViewerLive({ projectId: scope, on: true, scope, guest: false, backend, toast: () => {} }),
    );
    return null;
  }

  const onLive = (next: Live) => {
    live = next;
  };

  /** Opens the live site with a card's `route` asked for before its ticket, then loads it. */
  async function openOn(route: string) {
    const scope = `p-pending-${(ids += 1)}`;
    const ticket = new Promise((resolve) => {
      issue = () =>
        resolve({ kind: "ticket", src: `${ORIGIN}/pins`, expiresAt: Date.now() + 60_000 });
    });
    const backend = { liveTicket: () => ticket } as unknown as ViewerBackend;
    act(() => {
      root = createRoot(container);
      root.render(createElement(Capture, { scope, backend }));
    });
    act(() => live.showRoute(route));
    await act(async () => {
      issue();
      await ticket;
    });
    expect(live.frame.src).toBe(`${ORIGIN}/pins`);
    const load = live.frame.load;
    act(() => live.frame.onFrameLoad());
    return load;
  }

  it("doesn't navigate when the site opened on that page already", async () => {
    const load = await openOn("/pins/");
    expect(live.frame.phase).toBe("showing");
    expect(live.frame.load).toBe(load);
  });

  it("takes the site to another page once it has loaded", async () => {
    const load = await openOn("/pins/two");
    expect(live.frame.load).toBe(load + 1);
    expect(live.frame.src).toBe(`${ORIGIN}/pins/two`);
  });

  /** The page the frame reports it's on, as the overlay does on each page it loads. */
  function reportRoute(route: string) {
    const frame = { postMessage: vi.fn() };
    live.frame.attachFrame({ contentWindow: frame } as unknown as HTMLIFrameElement);
    const event = new MessageEvent("message", { data: { type: "route", route }, origin: ORIGIN });
    Object.defineProperty(event, "source", { value: frame });
    act(() => {
      window.dispatchEvent(event);
    });
  }

  it("says where the site landed after the card took it to a page", async () => {
    await openOn("/pins/two");
    expect(live.landing).toBeNull();
    reportRoute("/pins/two");
    expect(live.landing).toEqual({ asked: "/pins/two", landed: "/pins/two" });
  });

  it("says where a redirect took it, and nothing for the page it was on before", async () => {
    await openOn("/old");
    reportRoute("/pins");
    expect(live.landing).toBeNull();
    reportRoute("/new");
    expect(live.landing).toEqual({ asked: "/old", landed: "/new" });
  });

  it("says nothing when the site opened on the card's page and wasn't taken anywhere", async () => {
    await openOn("/pins/");
    reportRoute("/pins");
    expect(live.landing).toBeNull();
  });
});

describe("liveFallbackReason (D28)", () => {
  type Live = ReturnType<typeof useViewerLive>;
  interface Frame {
    turnedOff: boolean;
    ended: boolean;
    notice: { line: string; retry: boolean } | null;
    pinless: boolean;
    slow: boolean;
    reason: string | null;
  }
  const FRAME: Frame = {
    turnedOff: false,
    ended: false,
    notice: null,
    pinless: false,
    slow: false,
    reason: null,
  };
  const live = (change: Partial<Frame>, pick: "live" | "snapshot" = "live") =>
    ({ pick, frame: { ...FRAME, ...change } }) as unknown as Live;
  const timeout = {
    notice: { line: "The live site took too long.", retry: true },
    reason: "timeout",
  };

  it("names a notice line's reason, and the end of the connection", () => {
    expect(liveFallbackReason(live(timeout), false)).toBe("timeout");
    expect(liveFallbackReason(live({ ended: true }), false)).toBe("ended");
  });

  it("names live websites turned off for a member, whose toast says so; not for a guest", () => {
    expect(liveFallbackReason(live({ turnedOff: true }), false)).toBe("off");
    expect(liveFallbackReason(live({ turnedOff: true }), true)).toBeNull();
  });

  it("has none for a silent fallback, a slow load, a pinless page or the snapshot picked", () => {
    expect(liveFallbackReason(live({ reason: "off" }), false)).toBeNull();
    expect(liveFallbackReason(live({ slow: true }), false)).toBeNull();
    expect(liveFallbackReason(live({ pinless: true }), false)).toBeNull();
    expect(liveFallbackReason(live(timeout, "snapshot"), false)).toBeNull();
  });
});

describe("the notice row's line for a page without pins (W60)", () => {
  const pinless = {
    pick: "live",
    frame: { turnedOff: false, ended: false, notice: null, pinless: true, slow: false },
  } as unknown as Parameters<typeof liveNoticeLine>[0];

  it("says whether commenting is locked, for its line", () => {
    expect(liveNoticeLine(pinless)).toEqual({ kind: "pinless", locked: false });
    expect(liveNoticeLine(pinless, true)).toEqual({ kind: "pinless", locked: true });
  });
});

describe("the notice row's line behind a login (W7e)", () => {
  const liveWith = (reason: string) =>
    ({
      pick: "live",
      frame: {
        turnedOff: false,
        ended: false,
        notice: { line: "A line.", retry: false },
        reason,
        pinless: false,
        slow: false,
      },
    }) as unknown as Parameters<typeof liveNoticeLine>[0];

  it("marks a login, where Add site access may help", () => {
    expect(liveNoticeLine(liveWith("protected"))).toEqual({
      kind: "refused",
      line: "A line.",
      retry: false,
      login: true,
    });
    expect(liveNoticeLine(liveWith("too-large"))).toMatchObject({ login: false });
  });
});
