// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "./Dialog";
import { Menu } from "./Menu";
import type { MenuItem } from "./menu-item";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// happy-dom's Web Animations cancel with an unhandled AbortError on unmount: motion falls back
// to its own frame loop without them.
Reflect.deleteProperty(Element.prototype, "animate");

const NOTE = "No more to show.";

let container: HTMLDivElement;
let root: Root;
let chosen: string[];

const items: MenuItem[] = [
  { label: "Rename", onSelect: () => chosen.push("rename") },
  { label: "Delete", onSelect: () => chosen.push("delete"), disabled: true },
  { label: "Dark mode", kind: "checkbox", checked: false, onSelect: () => chosen.push("dark") },
];

function layout(desktop: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: desktop && query.includes("min-width"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

/** A menu in a dialog, inside something that hears the clicks reaching it through React. */
function MenuInDialog({ onClick }: { onClick?: () => void }) {
  const [open, setOpen] = useState(true);
  return createElement(
    "div",
    { onClick },
    createElement(Dialog, {
      open,
      onClose: () => setOpen(false),
      title: "Site access",
      testId: "dialog",
      children: createElement(Menu, { label: "Actions", items, note: NOTE, testId: "trigger" }),
    }),
  );
}

const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const trigger = () => find('[data-testid="trigger"]')!;
const menu = () => find('[role="menu"]');
const item = (index: number) =>
  document.querySelectorAll<HTMLElement>('[role^="menuitem"]')[index]!;
const click = (element: HTMLElement | null) => act(() => element?.click());

function press(key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  act(() => {
    document.activeElement?.dispatchEvent(event);
  });
  return event;
}

/** The sheet is leaving, or gone (its exit plays on a frame loop). */
const sheetGone = () => {
  const layer = find('[data-testid="menu-sheet"]')?.closest("[data-popup-open]");
  return !layer || layer.hasAttribute("inert");
};
const dialogOpen = () => find('[data-testid="dialog"]') !== null;

beforeEach(() => {
  chosen = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("a menu's sheet over a dialog", () => {
  beforeEach(() => {
    layout(false);
    act(() => root.render(createElement(MenuInDialog)));
    click(trigger());
  });

  it("sits outside the dialog, its menu holding only items", () => {
    expect(find('[data-testid="dialog"]')?.contains(menu())).toBe(false);
    expect(document.activeElement).toBe(item(0));
    expect(menu()?.querySelector("button[aria-label='Close'], h2, p")).toBeNull();
    const described = menu()?.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(described)?.textContent).toBe(NOTE);
  });

  it("takes Escape for itself, and the next one closes the dialog", () => {
    press("Escape");
    expect(sheetGone()).toBe(true);
    expect(dialogOpen()).toBe(true);
    expect(document.activeElement).toBe(trigger());
    expect(document.body.style.overflow).toBe("hidden");
    press("Escape");
    expect(document.body.style.overflow).toBe("");
  });

  it("closes on Tab with focus back on its trigger, not the dialog's first control", () => {
    expect(press("Tab").defaultPrevented).toBe(true);
    expect(sheetGone()).toBe(true);
    expect(document.activeElement).toBe(trigger());
  });

  it("moves over disabled items with the arrow keys, and doesn't pick them", () => {
    press("ArrowDown");
    expect(document.activeElement).toBe(item(1));
    click(item(1));
    expect(chosen).toEqual([]);
    expect(sheetGone()).toBe(false);
    press("End");
    expect(document.activeElement).toBe(item(2));
  });

  it("stays open for a checkbox, closes for an action", () => {
    click(item(2));
    expect(sheetGone()).toBe(false);
    click(item(0));
    expect(chosen).toEqual(["dark", "rename"]);
    expect(sheetGone()).toBe(true);
    expect(document.activeElement).toBe(trigger());
  });

  it("keeps its clicks from what it was opened from, and its scrim from the dialog", () => {
    const onClick = vi.fn();
    act(() => root.render(createElement(MenuInDialog, { onClick })));
    click(find('[data-popup-open] [data-testid="modal-scrim"]'));
    expect(onClick).not.toHaveBeenCalled();
    expect(sheetGone()).toBe(true);
    expect(dialogOpen()).toBe(true);
  });
});

describe("a menu with a title for its sheet", () => {
  const open = (desktop: boolean) => {
    layout(desktop);
    const props = { label: "Sort: Date", sheetTitle: "Sort by", items, testId: "trigger" };
    act(() => root.render(createElement(Menu, props)));
    click(trigger());
  };

  it("is named by it in the app layout, its trigger still by its label", () => {
    open(false);
    const titleId = menu()?.getAttribute("aria-labelledby") ?? "";
    expect(document.getElementById(titleId)?.textContent).toBe("Sort by");
    expect(trigger().getAttribute("aria-label")).toBe("Sort: Date");
  });

  it("keeps its label on desktop", () => {
    open(true);
    expect(menu()?.getAttribute("aria-label")).toBe("Sort: Date");
  });
});

describe("a menu's sheet whose trigger is hidden as it closes", () => {
  it("gives focus to the page's heading", () => {
    layout(false);
    act(() =>
      root.render(
        createElement(
          "div",
          null,
          createElement("h1", null, "Homepage"),
          createElement(Menu, { label: "More options", items, testId: "trigger" }),
        ),
      ),
    );
    click(trigger());
    // What a browser does for an element that isn't shown.
    trigger().focus = () => {};
    press("Escape");
    expect(sheetGone()).toBe(true);
    expect(document.activeElement).toBe(find("h1"));
  });
});

describe("a menu on desktop", () => {
  it("is a popup by its trigger", () => {
    layout(true);
    act(() => root.render(createElement(MenuInDialog)));
    click(trigger());
    expect(find('[data-testid="menu-sheet"]')).toBeNull();
    expect(trigger().parentElement?.contains(menu())).toBe(true);
    expect(document.activeElement).toBe(item(0));
  });
});
