// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Dialog } from "./Dialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// happy-dom's Web Animations cancel with an unhandled AbortError on unmount: motion falls back
// to its own frame loop without them.
Reflect.deleteProperty(Element.prototype, "animate");

let container: HTMLDivElement;
let root: Root;
let opener: HTMLButtonElement;
let elsewhere: HTMLButtonElement;

function render(open: boolean, returnFocus?: () => HTMLElement | null) {
  act(() => {
    root.render(
      createElement(Dialog, {
        open,
        onClose: () => undefined,
        title: "Site access",
        returnFocus,
        children: createElement("button", { type: "button" }, "Inside"),
      }),
    );
  });
}

beforeEach(() => {
  container = document.createElement("div");
  opener = document.createElement("button");
  elsewhere = document.createElement("button");
  document.body.append(opener, elsewhere, container);
  root = createRoot(container);
  opener.focus();
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

describe("Dialog's focus on close", () => {
  it("goes back to the opener", () => {
    render(true);
    expect(document.activeElement).not.toBe(opener);
    render(false);
    expect(document.activeElement).toBe(opener);
  });

  it("goes where returnFocus says instead, and to the opener when it says null", () => {
    render(true, () => elsewhere);
    render(false, () => elsewhere);
    expect(document.activeElement).toBe(elsewhere);
    opener.focus();
    render(true, () => null);
    render(false, () => null);
    expect(document.activeElement).toBe(opener);
  });
});
