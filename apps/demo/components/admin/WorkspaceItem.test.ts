import { describe, expect, it, vi } from "vitest";
import { liveMenuItem } from "./WorkspaceItem";

function handlers() {
  return { onLiveOn: vi.fn(), onLiveOff: vi.fn() };
}

describe("the live websites menu item", () => {
  it("turns them on in place, as a checkbox", () => {
    const on = handlers();
    const item = liveMenuItem({ liveProxy: false }, true, on);
    expect(item).toMatchObject({
      label: "Live websites",
      kind: "checkbox",
      checked: false,
      closes: false,
      disabled: false,
    });
    item.onSelect?.();
    expect(on.onLiveOn).toHaveBeenCalledTimes(1);
    expect(on.onLiveOff).not.toHaveBeenCalled();
  });

  it("closes the menu to ask before turning them off", () => {
    const off = handlers();
    const item = liveMenuItem({ liveProxy: true }, true, off);
    expect(item).toMatchObject({ checked: true, closes: true, disabled: false });
    item.onSelect?.();
    expect(off.onLiveOff).toHaveBeenCalledTimes(1);
  });

  it("can't turn them on without a live domain (W3), but can still turn them off", () => {
    expect(liveMenuItem({ liveProxy: false }, false, handlers())).toMatchObject({
      label: "Can't turn on live websites: no live domain",
      disabled: true,
    });
    expect(liveMenuItem({ liveProxy: true }, false, handlers())).toMatchObject({
      label: "Live websites",
      disabled: false,
    });
  });

  it("stays readable while the change is saving", () => {
    expect(liveMenuItem({ liveProxy: false }, true, handlers(), true).busy).toBe(true);
  });
});
