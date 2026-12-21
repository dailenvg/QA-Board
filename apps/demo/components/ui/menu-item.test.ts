import { describe, expect, it } from "vitest";
import { closesOnSelect, itemRole, ITEM_SELECTOR, menuSections, type MenuItem } from "./menu-item";

const noop = () => {};

describe("itemRole", () => {
  it("keeps plain and radio items as they were", () => {
    expect(itemRole({ label: "Rename", onSelect: noop })).toBe("menuitem");
    expect(itemRole({ label: "Name", onSelect: noop, checked: false })).toBe("menuitemradio");
    expect(itemRole({ label: "Date", onSelect: noop, checked: true })).toBe("menuitemradio");
  });

  it("makes a checkbox item a menuitemcheckbox, on or off", () => {
    expect(itemRole({ label: "Dark mode", kind: "checkbox", onSelect: noop })).toBe(
      "menuitemcheckbox",
    );
    expect(itemRole({ label: "Dark mode", kind: "checkbox", checked: true, onSelect: noop })).toBe(
      "menuitemcheckbox",
    );
  });

  it("makes a link a plain menuitem, current or not", () => {
    expect(itemRole({ label: "Account", href: "/account" })).toBe("menuitem");
    expect(itemRole({ label: "Account", href: "/account", current: true })).toBe("menuitem");
  });
});

describe("menuSections", () => {
  it("keeps ungrouped items in one section", () => {
    const items: MenuItem[] = [
      { label: "Rename", onSelect: noop },
      { label: "Delete", onSelect: noop, separatorBefore: true },
    ];
    expect(menuSections(items)).toEqual([{ label: null, items }]);
  });

  it("starts a section wherever the group changes, in order", () => {
    const pin: MenuItem = { label: "Pin number", group: "Sort by", checked: true, onSelect: noop };
    const priority: MenuItem = {
      label: "Priority",
      group: "Sort by",
      checked: false,
      onSelect: noop,
    };
    const all: MenuItem = { label: "All", group: "Show", checked: true, onSelect: noop };
    const info: MenuItem = { label: "Get info", onSelect: noop };
    expect(menuSections([pin, priority, all, info])).toEqual([
      { label: "Sort by", items: [pin, priority] },
      { label: "Show", items: [all] },
      { label: null, items: [info] },
    ]);
  });
});

describe("closesOnSelect", () => {
  it("closes for actions, options and links", () => {
    const items: MenuItem[] = [
      { label: "Rename", onSelect: noop },
      { label: "Name", onSelect: noop, checked: true },
      { label: "Account", href: "/account" },
    ];
    expect(items.map(closesOnSelect)).toEqual([true, true, true]);
  });

  it("stays open for a checkbox, toggled in place, and a keepOpen action", () => {
    expect(closesOnSelect({ label: "Dark mode", kind: "checkbox", onSelect: noop })).toBe(false);
    expect(closesOnSelect({ label: "Sign out", keepOpen: true, onSelect: noop })).toBe(false);
    // A setting that asks first closes for its dialog.
    expect(
      closesOnSelect({ label: "Live websites", kind: "checkbox", closes: true, onSelect: noop }),
    ).toBe(true);
  });
});

describe("ITEM_SELECTOR", () => {
  it("matches every item role and not a separator, so arrow keys skip separators", () => {
    // `[role^="menuitem"]`: a prefix match on the role attribute.
    const prefix = /^\[role\^="(.+)"\]$/.exec(ITEM_SELECTOR)?.[1] ?? "";
    for (const role of ["menuitem", "menuitemradio", "menuitemcheckbox"]) {
      expect(role.startsWith(prefix)).toBe(true);
    }
    expect("separator".startsWith(prefix)).toBe(false);
  });
});
