import { describe, expect, it } from "vitest";
import { finishedBy, finishedCopy, finishedGuideLine, reviewersLeft } from "./finished-copy";

const NOW = new Date(2026, 10, 16, 9, 0).getTime();
const AT = new Date(2026, 10, 14, 15, 0).getTime();
const ANA = { name: "Ana", at: AT, commentCount: 2, openCount: 1 };

describe("a guest's finished review", () => {
  it("is this browser's own only when it finished that one", () => {
    expect(finishedBy(ANA, AT, false)).toEqual({ who: "you", at: AT });
    expect(finishedBy(ANA, AT - 1, false)).toEqual({ who: "guest", name: "Ana", at: AT });
    expect(finishedBy(null, null, true)).toEqual({ who: "unknown" });
    expect(finishedBy(null, AT, false)).toBeNull();
  });

  it("says who finished and when, or only that it's finished before the name arrives", () => {
    expect(finishedCopy({ who: "you", at: AT }, "Acme", NOW)).toEqual({
      reason: "You finished this review on Nov 14, so new comments can't be added.",
      note: "You finished this review on Nov 14. You can still read every comment.",
      notice:
        "You finished this review on Nov 14, so new comments can't be added. You can still browse this project and read every comment, and Acme can reopen it.",
    });
    expect(finishedCopy({ who: "guest", name: "Ana", at: AT }, "Acme", NOW).reason).toBe(
      "Ana finished this review on Nov 14, so new comments can't be added.",
    );
    expect(finishedCopy({ who: "unknown" }, "Acme", NOW)).toEqual({
      reason: "This review is finished, so new comments can't be added.",
      note: "This review is finished. You can still read every comment.",
      notice:
        "This review is finished, so new comments can't be added. You can still browse this project and read every comment, and Acme can reopen it.",
    });
    expect(finishedGuideLine({ who: "guest", name: "Ana", at: AT }, NOW)).toBe(
      "Ana finished this review on Nov 14. You can still browse and read every comment.",
    );
  });

  it("counts reviewers' comments for the Finish dialog (D20)", () => {
    expect(reviewersLeft(0, 0)).toBe("Reviewers haven't left any comments yet.");
    expect(reviewersLeft(1, 1)).toBe("Reviewers left 1 comment, still open.");
    expect(reviewersLeft(1, 0)).toBe("Reviewers left 1 comment, already resolved.");
    expect(reviewersLeft(5, 2)).toBe("Reviewers left 5 comments, 2 still open.");
    expect(reviewersLeft(5, 5)).toBe("Reviewers left 5 comments, all still open.");
    expect(reviewersLeft(5, 0)).toBe("Reviewers left 5 comments, all resolved.");
  });
});
