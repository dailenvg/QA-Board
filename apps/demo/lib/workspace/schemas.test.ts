import { describe, expect, it } from "vitest";
import { LIVE } from "@/test/live-fixture";
import { commentCreateSchema } from "./schemas";

const COMMENT = { id: "c1", x: 10, y: 20, body: "Tighten this", author: "Ana" };

describe("commentCreateSchema", () => {
  it("takes a comment placed on the live site, its label cleaned and capped", () => {
    expect(commentCreateSchema.parse({ ...COMMENT, live: LIVE })).toMatchObject({ live: LIVE });
    const label = `\u2066 ${"Buy now ".repeat(40)}`;
    const parsed = commentCreateSchema.parse({
      ...COMMENT,
      live: { ...LIVE, anchor: { ...LIVE.anchor, label } },
    });
    // Cut at 120 characters, where a space falls: it goes too.
    expect(parsed.live?.anchor.label).toBe("Buy now ".repeat(15).trimEnd());
  });

  it("refuses live beside a snapshot or a page", () => {
    for (const surface of [{ snapshotId: "s1" }, { pageId: "page-1" }]) {
      expect(commentCreateSchema.safeParse({ ...COMMENT, ...surface, live: LIVE }).success).toBe(
        false,
      );
      expect(commentCreateSchema.safeParse({ ...COMMENT, ...surface }).success).toBe(true);
    }
  });

  it("refuses a live route that could lead off the site", () => {
    for (const route of ["//evil.example/x", "/\\evil", "/a/../..//evil"]) {
      const live = { ...LIVE, route };
      expect(commentCreateSchema.safeParse({ ...COMMENT, live }).success, route).toBe(false);
    }
  });
});
