// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import { liveNoticeLine, useViewerLive } from "./use-viewer-live";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let ids = 0;
let container: HTMLDivElement;
let root: Root | null;

function Harness({ scope, backend }: { scope: string; backend: ViewerBackend }) {
  const live = useViewerLive({
    projectId: scope,
    on: true,
    scope,
    guest: false,
    backend,
    toast: () => {},
  });
  return createElement("span", { "data-pick": live.pick });
}

/** The server's render of the harness, hydrated as the viewer would be, with what React reported. */
async function hydrate(scope: string, liveTicket = vi.fn()) {
  const backend = { liveTicket } as unknown as ViewerBackend;
  const element = createElement(Harness, { scope, backend });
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
    expect(liveNoticeLine(live, "browse")).toBeNull();
  });
});
