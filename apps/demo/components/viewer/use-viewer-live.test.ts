// @vitest-environment happy-dom
import { act, createElement } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ViewerBackend } from "@/lib/viewer-backend/backend";
import { useViewerLive } from "./use-viewer-live";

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
