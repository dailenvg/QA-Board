import { describe, expect, it } from "vitest";
import type { SquiggyEvent } from "./events";
import { activeReaction, REACTION_MS, reactionMood, resolveMood } from "./mood-engine";
import type { WorkspaceSummary } from "./mood-engine";
import { currentSpeech } from "./speech";
import { arrivalUnderWay, heldAfter } from "./use-held-arrival";

const arrived = {
  type: "reactions-arrived",
  reaction: "hmm",
  count: 2,
  people: 2,
  subject: "Footer links",
  projectId: "p1",
  commentId: "c1",
} as const satisfies SquiggyEvent;

const waiting: WorkspaceSummary = {
  projects: 1,
  active: 1,
  resolved: 0,
  busiestFolder: { id: "f", name: "Launch", active: 1 },
  storage: null,
};

describe("others' new reactions, held for the Overview visit (U19, WCAG 2.2.1)", () => {
  it("keeps the line after REACTION_MS, while the mood goes back to the workspace's", () => {
    const record = { event: arrived, at: 1000 };
    const later = 1000 + REACTION_MS + 1;
    const reaction = activeReaction(record, later)?.event ?? null;
    expect(reaction).toBeNull();
    const mood = resolveMood({
      reaction: reaction ? reactionMood(reaction) : null,
      attention: null,
      ambient: "thinking",
      asleep: false,
    });
    expect(mood).toBe("thinking");
    expect(currentSpeech(reaction, waiting, arrived)).toMatchObject({
      kind: "reactions-arrived",
      href: "/p/p1?comment=c1",
    });
  });

  it("outranks the workspace's line, storage nearly full included", () => {
    const near = { ...waiting, storage: { level: "near", percent: 86 } } as const;
    expect(currentSpeech(null, waiting, arrived)?.kind).toBe("reactions-arrived");
    expect(currentSpeech(null, near, arrived)?.kind).toBe("reactions-arrived");
    expect(currentSpeech(arrived, near)?.kind).toBe("reactions-arrived");
  });

  it("gives way to full storage, live or held: its warning shows instead (D1)", () => {
    const full = { ...waiting, storage: { level: "over", percent: 100 } } as const;
    const storage = { kind: "storage", level: "over", percent: 100 };
    expect(currentSpeech(arrived, full)).toEqual(storage);
    expect(currentSpeech(null, full, arrived)).toEqual(storage);
    expect(currentSpeech(arrived, full, arrived)).toEqual(storage);
    // Other lines still say theirs while storage is full.
    expect(currentSpeech({ type: "comment-resolved" }, full, arrived)?.kind).toBe("just-resolved");
  });

  it("gives way while a later event says its own line, and stays through the viewer's own", () => {
    expect(currentSpeech({ type: "comment-resolved" }, waiting, arrived)?.kind).toBe(
      "just-resolved",
    );
    expect(
      currentSpeech({ type: "reaction-added", reaction: "love" }, waiting, arrived)?.kind,
    ).toBe("reactions-arrived");
  });

  it("is replaced by a later line-bearing event or a newer arrival, never by the viewer's own reaction", () => {
    expect(heldAfter(arrived, { type: "reaction-added", reaction: "love" })).toBe(arrived);
    expect(heldAfter(arrived, { type: "reaction-removed" })).toBe(arrived);
    expect(heldAfter(arrived, { type: "project-created", projectName: "Site" })).toBeNull();
    expect(heldAfter(arrived, { type: "save-failed" })).toBeNull();
    const newer = { ...arrived, reaction: "love", commentId: "c2" } as const;
    expect(heldAfter(arrived, newer)).toBe(newer);
    expect(heldAfter(null, { type: "reaction-added", reaction: "wow" })).toBeNull();
  });

  it("is picked up by an Overview mounted within the moment, never after it", () => {
    const record = { event: arrived, at: 1000 };
    expect(arrivalUnderWay(record, 1000 + REACTION_MS - 1)).toBe(arrived);
    expect(arrivalUnderWay(record, 1000 + REACTION_MS)).toBeNull();
    expect(arrivalUnderWay({ event: { type: "comment-resolved" }, at: 1000 }, 1001)).toBeNull();
    expect(arrivalUnderWay(null, 0)).toBeNull();
  });
});
