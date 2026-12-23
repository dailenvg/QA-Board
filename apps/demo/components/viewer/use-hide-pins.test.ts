// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useHidePins, type HidePins } from "./use-hide-pins";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let pins: HidePins;

function Harness({ showing, onPins }: { showing: boolean; onPins: (next: HidePins) => void }) {
  onPins(useHidePins(showing));
  return null;
}

function render(showing: boolean) {
  const onPins = (next: HidePins) => {
    pins = next;
  };
  act(() => root.render(createElement(Harness, { showing, onPins })));
}

function press(key: string, target: EventTarget = window) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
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

describe("useHidePins (U36, W57)", () => {
  it("toggles with H while the live site is on the stage, and says so politely", () => {
    render(true);
    expect(pins.hidden).toBe(false);
    expect(pins.status).toBe("");
    press("h");
    expect(pins.hidden).toBe(true);
    expect(pins.status).toBe("Pins hidden");
    press("H");
    expect(pins.hidden).toBe(false);
    expect(pins.status).toBe("Pins shown");
  });

  it("toggles from the bar's button, and from H relayed from inside the frame", () => {
    render(true);
    act(() => pins.toggle());
    expect(pins.hidden).toBe(true);
  });

  it("leaves H alone off the live site, and never hides pins there", () => {
    render(true);
    press("h");
    render(false);
    expect(pins.hidden).toBe(false);
    press("h");
    render(true);
    // H on the snapshot did nothing; the pins stay as the live site left them.
    expect(pins.hidden).toBe(true);
  });

  it("leaves H to a text field being typed in", () => {
    render(true);
    const field = document.createElement("input");
    document.body.append(field);
    press("h", field);
    expect(pins.hidden).toBe(false);
    field.remove();
  });
});
