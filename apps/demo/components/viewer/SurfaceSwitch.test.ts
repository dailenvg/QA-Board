// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { SurfacePick } from "./surface";
import { SurfaceSwitch } from "./SurfaceSwitch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// happy-dom's Web Animations cancel with an unhandled AbortError on unmount: motion falls back
// to its own frame loop without them.
Reflect.deleteProperty(Element.prototype, "animate");

let container: HTMLDivElement;
let root: Root;
let onChange: Mock<(pick: SurfacePick) => void>;

const option = (id: string) =>
  container.querySelector<HTMLButtonElement>(`[data-testid="surface-${id}"]`);

beforeEach(() => {
  onChange = vi.fn<(pick: SurfacePick) => void>();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(SurfaceSwitch, { value: "snapshot", onChange })));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("SurfaceSwitch", () => {
  it("picks Live site in either mode, since live pins can be placed (D50 lifted)", () => {
    expect(option("live")?.getAttribute("aria-disabled")).toBeNull();
    act(() => option("live")?.click());
    expect(onChange).toHaveBeenCalledWith("live");
  });
});
