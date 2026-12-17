import { describe, expect, it, vi } from "vitest";
import type { ShimWindow } from "../test/fake-realm";
import { installHistoryShim } from "./history";

describe("history.pushState and replaceState (D2)", () => {
  it("makes the site's own URLs relative, then says the route may have changed", () => {
    const calls: unknown[][] = [];
    class History {
      pushState(...args: unknown[]) {
        calls.push(["push", ...args]);
      }
      replaceState(...args: unknown[]) {
        calls.push(["replace", ...args]);
      }
    }
    const onChange = vi.fn();
    const win = {
      History,
      document: { baseURI: "https://tabc.live.squintreview.app/" },
    } as unknown as ShimWindow;
    installHistoryShim(win, "https://acme.example", onChange);
    const history = new History();
    history.pushState({ a: 1 }, "", "https://acme.example/pricing?x=1");
    history.replaceState(null, "");
    history.pushState(null, "", "/about");
    expect(calls).toEqual([
      ["push", { a: 1 }, "", "/pricing?x=1"],
      ["replace", null, ""],
      ["push", null, "", "/about"],
    ]);
    expect(onChange).toHaveBeenCalledTimes(3);
  });
});
