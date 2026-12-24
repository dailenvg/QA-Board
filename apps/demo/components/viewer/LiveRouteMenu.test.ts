import { describe, expect, it, vi } from "vitest";
import { liveRouteItems, NO_PAGES } from "./LiveRouteMenu";

describe("the live route menu's items", () => {
  it("lists pages with comments, the current one marked, each named with its count", () => {
    const navigate = vi.fn();
    const items = liveRouteItems(
      "/pricing",
      [
        { route: "/pricing", count: 3 },
        { route: "/about", count: 1 },
      ],
      navigate,
      null,
    );
    expect(
      items.map(({ label, name, count, current, group }) => ({
        label,
        name,
        count,
        current,
        group,
      })),
    ).toEqual([
      {
        label: "/pricing",
        name: "/pricing, 3 comments",
        count: 3,
        current: true,
        group: "Pages with comments",
      },
      {
        label: "/about",
        name: "/about, 1 comment",
        count: 1,
        current: false,
        group: "Pages with comments",
      },
    ]);
    items[1]?.onSelect?.();
    expect(navigate).toHaveBeenCalledWith("/about");
  });

  it("has no item for an empty list: the menu says so in a note instead", () => {
    expect(liveRouteItems("/", [], vi.fn(), null)).toEqual([]);
    expect(NO_PAGES).toBe("No comments on any page yet.");
  });

  it("puts Forward first on phones, unavailable at the end of the list", () => {
    const onForward = vi.fn();
    const [forward] = liveRouteItems("/", [], vi.fn(), { route: null, onForward });
    expect(forward).toMatchObject({ label: "Forward", disabled: true });
    expect(liveRouteItems("/", [], vi.fn(), { route: null, onForward })).toHaveLength(1);
    const [ready] = liveRouteItems("/", [], vi.fn(), { route: "/next", onForward });
    expect(ready).toMatchObject({ label: "Forward", disabled: false });
    ready?.onSelect?.();
    expect(onForward).toHaveBeenCalledTimes(1);
  });

  it("lists Edit site access on phones, where it's offered, before the pages (U23, W38)", () => {
    const onSiteAccess = vi.fn();
    const items = liveRouteItems(
      "/",
      [{ route: "/", count: 1 }],
      vi.fn(),
      null,
      null,
      onSiteAccess,
    );
    expect(items[0]).toMatchObject({ id: "site-access", label: "Edit site access", icon: "lock" });
    items[0]?.onSelect?.();
    expect(onSiteAccess).toHaveBeenCalledTimes(1);
    expect(liveRouteItems("/", [], vi.fn(), null, null, null)).toEqual([]);
  });
});
