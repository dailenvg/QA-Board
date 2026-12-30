// @vitest-environment happy-dom
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BreakpointSwitch } from "./BreakpointSwitch";
import {
  createTopBarItems,
  TopBarItemsContext,
  useTopBarItem,
  useTopBarNote,
  type TopBarItems,
} from "./top-bar-items";
import { TopBarMenu } from "./TopBarMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// happy-dom's Web Animations cancel with an unhandled AbortError on unmount: motion falls back
// to its own frame loop without them.
Reflect.deleteProperty(Element.prototype, "animate");

const chosen: string[] = [];

/** A control that hands over How it works, and a status above the items. */
function Guide() {
  useTopBarNote("status", "Comments in");
  useTopBarItem("guide", { label: "How it works", onSelect: () => chosen.push("guide") });
  return null;
}

let container: HTMLDivElement;
let root: Root;
let bar: TopBarItems;

function render({ guide = true } = {}) {
  act(() =>
    root.render(
      createElement(
        TopBarItemsContext,
        { value: bar },
        createElement(
          Fragment,
          null,
          guide ? createElement(Guide) : null,
          createElement(BreakpointSwitch, {
            value: "desktop",
            onChange: (next) => chosen.push(next),
            counts: { desktop: 0, tablet: 0, mobile: 2 },
          }),
          createElement(TopBarMenu, { bar }),
        ),
      ),
    ),
  );
}

const trigger = () => document.querySelector<HTMLElement>('[data-testid="top-bar-menu"]')!;
/** The open menu: not one still leaving. */
const menu = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[role="menu"]')).find(
    (element) => !element.closest("[inert]"),
  )!;
const items = () => Array.from(menu().querySelectorAll<HTMLElement>('[role^="menuitem"]'));
const click = (element: HTMLElement | undefined) => act(() => element?.click());

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  chosen.length = 0;
  bar = createTopBarItems();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("the top bar's menu", () => {
  it("holds what the bar's controls hand over, in its own order, described by the status", () => {
    render();
    click(trigger());
    expect(items().map((item) => item.textContent)).toEqual([
      "Screen size: Desktop",
      "How it works",
    ]);
    const lead = document.getElementById(menu().getAttribute("aria-describedby")!);
    expect(lead?.textContent).toBe("Comments in");
  });

  it("does what the control does, and lets go of one that leaves", () => {
    render();
    click(trigger());
    click(items()[1]);
    expect(chosen).toEqual(["guide"]);
    expect(document.activeElement).toBe(trigger());
    render({ guide: false });
    click(trigger());
    expect(items().map((item) => item.textContent)).toEqual(["Screen size: Desktop"]);
    expect(menu().getAttribute("aria-describedby")).toBeNull();
  });

  it("opens a control's own menu, which gives focus back to it", () => {
    render();
    click(trigger());
    click(items()[0]);
    expect(items().map((item) => item.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
      "false",
    ]);
    expect(items()[2]?.getAttribute("aria-label")).toBe("Mobile, 2 active comments");
    click(items()[2]);
    expect(chosen).toEqual(["mobile"]);
    expect(document.activeElement).toBe(trigger());
  });
});
