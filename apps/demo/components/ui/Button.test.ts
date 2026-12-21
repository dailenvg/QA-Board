// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Button, type ButtonProps } from "./Button";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// happy-dom's Web Animations cancel with an unhandled AbortError on unmount: motion falls back
// to its own frame loop without them.
Reflect.deleteProperty(Element.prototype, "animate");

let container: HTMLDivElement;
let root: Root;

function button(props: Omit<ButtonProps, "children">): HTMLButtonElement {
  act(() => root.render(createElement(Button, { ...props, children: "Save" })));
  const found = container.querySelector("button");
  if (!found) throw new Error("No button");
  return found;
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("Button's ARIA states", () => {
  it("passes a caller's own aria-busy and aria-disabled through, false included", () => {
    const own = button({ "aria-busy": true, "aria-disabled": false });
    expect(own.getAttribute("aria-busy")).toBe("true");
    expect(own.getAttribute("aria-disabled")).toBe("false");
    expect(button({ "aria-disabled": true }).getAttribute("aria-disabled")).toBe("true");
    expect(button({ "aria-busy": false }).getAttribute("aria-busy")).toBe("false");
  });

  it("adds nothing when neither the caller nor `busy` asks", () => {
    const plain = button({});
    expect(plain.hasAttribute("aria-busy")).toBe(false);
    expect(plain.hasAttribute("aria-disabled")).toBe(false);
  });

  it("marks a busy button unavailable and busy, at full strength", () => {
    const busy = button({ busy: true });
    expect(busy.getAttribute("aria-disabled")).toBe("true");
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.className).toContain("aria-disabled:opacity-100!");
  });
});
