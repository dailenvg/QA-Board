import { describe, expect, it } from "vitest";
import type { SharedComment } from "../share/types";
import { LIVE } from "@/test/live-fixture";
import { placeOf } from "./load-message";

const COMMENT: SharedComment = {
  id: "c1",
  x: 10,
  y: 20,
  body: "b",
  author: "Ana",
  status: "active",
  createdAt: 1,
  updatedAt: 1,
};

const WEBSITE = {
  source: { kind: "url", url: "https://acme.example/" },
  widths: new Map([["s1", 1440]]),
} as Parameters<typeof placeOf>[1];

describe("placeOf (W34, D47, F2)", () => {
  it("names a comment on the live site by its breakpoint and page", () => {
    const live = {
      ...LIVE,
      route: "/pricing/?utm_source=mail#faq",
      breakpoint: "desktop" as const,
    };
    expect(placeOf({ ...COMMENT, live }, WEBSITE)).toBe("Desktop on /pricing");
    expect(placeOf({ ...COMMENT, live: LIVE }, WEBSITE)).toBe("Tablet on /pricing?plan=pro");
  });

  it("keeps Live page for a legacy frame comment, and a snapshot's breakpoint", () => {
    expect(placeOf(COMMENT, WEBSITE)).toBe("Live page");
    expect(placeOf({ ...COMMENT, snapshotId: "s1" }, WEBSITE)).toBe("Desktop");
    expect(placeOf({ ...COMMENT, snapshotId: "gone" }, WEBSITE)).toBe("Snapshot unavailable");
  });
});
