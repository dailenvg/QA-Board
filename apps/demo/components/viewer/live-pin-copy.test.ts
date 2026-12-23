import { describe, expect, it } from "vitest";
import { LIVE } from "@/test/live-fixture";
import { LIVE_PIN_COPY, liveInfoRows, missingNote } from "./live-pin-copy";

describe("live pin copy", () => {
  it("names an edge marker by its count and edge, verb first (W43)", () => {
    expect(LIVE_PIN_COPY.edge(1, "above")).toBe("Show 1 comment above");
    expect(LIVE_PIN_COPY.edge(4, "below")).toBe("Show the nearest of 4 comments below");
  });

  it("names the missing element when its label was read, and the screenshot only with a crop (W47a)", () => {
    expect(missingNote("Pro plan", true)).toBe(
      "Squint can't find the element this was placed on: Pro plan. The page may have changed. The screenshot shows what was there.",
    );
    expect(missingNote(undefined, false)).toBe(
      "Squint can't find the element this was placed on. The page may have changed.",
    );
  });

  it("gives Get info the page, breakpoint with width and element (W22, W48)", () => {
    expect(liveInfoRows(LIVE)).toEqual([
      { label: "Placed on", value: "/pricing?plan=pro#faq on the live site" },
      { label: "Breakpoint", value: "Tablet, 768px wide" },
      { label: "Element", value: "Pro plan" },
    ]);
    const unlabelled = { ...LIVE, anchor: { ...LIVE.anchor, label: undefined } };
    expect(liveInfoRows(unlabelled)[2]).toEqual({ label: "Element", value: "Not recorded" });
  });
});
