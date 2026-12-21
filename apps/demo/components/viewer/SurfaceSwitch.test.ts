// @vitest-environment happy-dom
import type * as MotionModule from "motion/react";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { SurfacePick } from "./surface";
import { SurfaceSwitch } from "./SurfaceSwitch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Exits are motion's to animate; here the reason simply goes, so its absence can be checked.
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof MotionModule>()),
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
}));

// happy-dom's Web Animations cancel with an unhandled AbortError on unmount: motion falls back
// to its own frame loop without them.
Reflect.deleteProperty(Element.prototype, "animate");

const REASON = "Switch to Browse to see the live site.";
let container: HTMLDivElement;
let root: Root;
let onChange: Mock<(pick: SurfacePick) => void>;

function render(liveUnavailable: string | null) {
  act(() =>
    root.render(createElement(SurfaceSwitch, { value: "snapshot", onChange, liveUnavailable })),
  );
}

const live = () => container.querySelector<HTMLButtonElement>('[data-testid="surface-live"]');
const reason = () => container.querySelector('[data-testid="surface-live-reason"]');

beforeEach(() => {
  onChange = vi.fn<(pick: SurfacePick) => void>();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("SurfaceSwitch", () => {
  it("shows why Live site can't be picked when it's tapped, since touch has no tooltip", () => {
    render(REASON);
    act(() => live()?.click());
    expect(onChange).not.toHaveBeenCalled();
    expect(reason()?.textContent).toBe(REASON);
    act(() => live()?.click());
    expect(reason()).toBeNull();
  });

  it("hides the reason on a tap elsewhere", () => {
    render(REASON);
    act(() => live()?.click());
    act(() => {
      document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });
    expect(reason()).toBeNull();
  });

  it("picks Live site when it can be picked", () => {
    render(null);
    act(() => live()?.click());
    expect(onChange).toHaveBeenCalledWith("live");
    expect(reason()).toBeNull();
  });
});
