import { describe, expect, it } from "vitest";
import type { ClientBrand, FolderClientEntry } from "@/lib/share/types";
import { commentCounts, entryChip, folderInvitation, projectCount } from "./folder-copy";

const BRAND: ClientBrand = {
  custom: true,
  name: "Acme",
  color: null,
  hasLogo: false,
  logoVersion: null,
  iconVersion: "v",
};

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 4, 12);

const open = (patch: Partial<Extract<FolderClientEntry, { locked: false }>> = {}) =>
  ({
    key: "k".repeat(22),
    name: "Home",
    kind: "website",
    locked: false,
    pages: 1,
    thumb: null,
    counts: { comments: 0, open: 0 },
    closure: "open",
    reviewEndsAt: null,
    signOff: null,
    ...patch,
  }) satisfies FolderClientEntry;

describe("a folder link's guest copy", () => {
  it("invites the client, or you, to review these projects", () => {
    expect(folderInvitation(BRAND, "Bravo")).toBe(
      "Acme has invited Bravo to review these projects. Open one to leave feedback.",
    );
    expect(folderInvitation(BRAND, null)).toBe(
      "Acme has invited you to review these projects. Open one to leave feedback.",
    );
  });

  it("counts projects and comments in the shipped words", () => {
    expect(projectCount(1)).toBe("1 project");
    expect(projectCount(3)).toBe("3 projects");
    expect(commentCounts({ comments: 0, open: 0 }).shown).toBe("No comments yet");
    expect(commentCounts({ comments: 1, open: 1 }).shown).toBe("1 comment · 1 open");
    expect(commentCounts({ comments: 1, open: 0 }).shown).toBe("1 comment · resolved");
    expect(commentCounts({ comments: 4, open: 0 }).shown).toBe("4 comments · all resolved");
    expect(commentCounts({ comments: 4, open: 2 })).toEqual({
      shown: "4 comments · 2 open",
      spoken: "4 comments, 2 open",
    });
  });

  it("chips a tile's state: password, finished, paused, closed, time left, or nothing", () => {
    expect(entryChip({ key: "k", name: "A", kind: "pdf", locked: true }, NOW)).toEqual({
      kind: "password",
      label: "Password needed",
    });
    const finished = open({ closure: "signed-off", signOff: { name: "Cleo", at: NOW } });
    expect(entryChip(finished, NOW)).toEqual({ kind: "finished", label: "Finished by Cleo" });
    expect(entryChip(open({ closure: "comments-paused" }), NOW)?.kind).toBe("paused");
    expect(entryChip(open({ closure: "closed", reviewEndsAt: NOW - HOUR }), NOW)?.kind).toBe(
      "closed",
    );
    // The window ran out since the list was read: closed by this clock.
    expect(entryChip(open({ reviewEndsAt: NOW - 1 }), NOW)?.kind).toBe("closed");
    expect(entryChip(open({ reviewEndsAt: NOW + 50 * HOUR }), NOW)).toMatchObject({
      kind: "open",
      lastDay: false,
      left: { days: 2, hours: 2 },
    });
    expect(entryChip(open({ reviewEndsAt: NOW + 5 * HOUR }), NOW)).toMatchObject({
      kind: "open",
      lastDay: true,
    });
    expect(entryChip(open(), NOW)).toBeNull();
  });
});
