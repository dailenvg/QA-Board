import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isEditable, relayInput } from "./keys";
import type { OverlayMessage } from "./protocol";
import { openPage, plainEvent, type TestPage } from "./test/page";

let posted: OverlayMessage[];
let page: TestPage;

beforeEach(() => {
  vi.useFakeTimers();
  posted = [];
  page = openPage(
    undefined,
    '<input id="text"><input id="box" type="checkbox"><textarea id="area"></textarea>' +
      '<div id="rich" contenteditable="true"></div><button id="go">Go</button>',
  );
  // The relay checks `defaultPrevented` on a timer, after the page's listeners: faked here.
  Object.defineProperty(page.win, "setTimeout", { value: globalThis.setTimeout });
  relayInput(page.win, (message) => posted.push(message));
});

afterEach(async () => {
  vi.useRealTimers();
  await page.close();
});

function press(id: string, init: KeyboardEventInit, handledByPage = false) {
  const element = page.doc.getElementById(id) as HTMLElement;
  if (handledByPage) element.addEventListener("keydown", (event) => event.preventDefault());
  element.dispatchEvent(
    new page.win.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
  );
  vi.runAllTimers();
}

describe("key relay (S3)", () => {
  it("relays C, H and Escape from the page", () => {
    press("go", { key: "c" });
    press("go", { key: "H" });
    press("go", { key: "Escape" });
    expect(posted).toEqual([
      { type: "key", key: "C" },
      { type: "key", key: "H" },
      { type: "key", key: "Escape" },
    ]);
  });

  it.each(["text", "area", "rich"])("skips keys typed into #%s", (id) => {
    press(id, { key: "c" });
    press(id, { key: "Escape" });
    expect(posted).toEqual([]);
  });

  it("relays from a checkbox, which takes no typing", () => {
    press("box", { key: "h" });
    expect(posted).toEqual([{ type: "key", key: "H" }]);
  });

  it("skips keys the page handled, modified keys, repeats and other keys", () => {
    press("go", { key: "c" }, true);
    press("go", { key: "c", metaKey: true });
    press("go", { key: "c", ctrlKey: true });
    press("go", { key: "h", repeat: true });
    press("go", { key: "x" });
    expect(posted).toEqual([]);
  });

  it("relays every pointerdown", () => {
    page.doc.body.dispatchEvent(plainEvent(page.win, "pointerdown"));
    expect(posted).toEqual([{ type: "pointerdown" }]);
  });

  it("knows what's editable", () => {
    expect(isEditable(page.doc.getElementById("text"))).toBe(true);
    expect(isEditable(page.doc.getElementById("box"))).toBe(false);
    expect(isEditable(null)).toBe(false);
  });
});
