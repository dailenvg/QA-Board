import { describe, expect, it } from "vitest";
import {
  countPhrase,
  historyLine,
  reopenDescription,
  reopenedLine,
  reopenedMessage,
  reopenSuccess,
  signOffSummary,
} from "./sign-off-copy";

const NOW = new Date(2026, 10, 12, 9, 0).getTime();
const DAY = new Date(2026, 10, 10, 15, 0).getTime();
const END = new Date(2026, 10, 14, 15, 30).getTime();

describe("the team's sign-off words", () => {
  it("counts comments and how many are open, as the bar and the row say it", () => {
    expect(countPhrase(0, 0)).toBe("no client comments");
    expect(countPhrase(1, 1)).toBe("1 comment, 1 open");
    expect(countPhrase(1, 0)).toBe("1 comment, resolved");
    expect(countPhrase(4, 0)).toBe("4 comments, all resolved");
    expect(countPhrase(4, 2)).toBe("4 comments, 2 open");
  });

  it("sums up a sign-off and its history", () => {
    const signOff = { id: "s", name: "Ana", at: DAY, note: null, commentCount: 3, openCount: 1 };
    expect(signOffSummary(signOff, NOW)).toBe(
      "Ana finished the review on Nov 10 · 3 comments, 1 open.",
    );
    expect(historyLine({ ...signOff, commentCount: 0 }, NOW)).toBe("Ana · Nov 10 · no comments");
    expect(historyLine({ ...signOff, commentCount: 1 }, NOW)).toBe("Ana · Nov 10 · 1 comment");
    expect(reopenedLine(DAY, "Mia", NOW)).toBe("Reopened by Mia on Nov 10");
    expect(reopenedLine(DAY, null, NOW)).toBe("Reopened on Nov 10");
  });

  it("says what Reopen does in each of its four cases (U24)", () => {
    const stays = "Ana's sign-off stays in the history.";
    expect(reopenDescription("Ana", false, false)).toBe(
      `Clients with the link can comment again. ${stays}`,
    );
    expect(reopenDescription("Ana", false, true)).toBe(
      `Clients with the link can comment again, and paused comments resume too. ${stays}`,
    );
    expect(reopenDescription("Ana", true, false)).toBe(
      `The review window has closed too, so reopening extends it by the time you choose. ${stays}`,
    );
    expect(reopenDescription("Ana", true, true)).toBe(
      `The review window has closed and comments are paused too. Reopening resumes comments and extends the window by the time you choose. ${stays}`,
    );
  });

  it("says a Reopen resumed comments by the server's answer, not the tab's copy (N6)", () => {
    expect(reopenSuccess({ resumed: true, reviewEndsAt: null })).toBe(
      "Review reopened and comments resumed. Clients can comment again.",
    );
    expect(reopenSuccess({ resumed: false, reviewEndsAt: END })).toBe(
      "Review reopened. Clients can comment until Sat, Nov 14 · 3:30 PM.",
    );
  });

  it("says what a Reopen came to (W15)", () => {
    expect(reopenedMessage(false, END)).toBe(
      "Review reopened. Clients can comment until Sat, Nov 14 · 3:30 PM.",
    );
    expect(reopenedMessage(false, null)).toBe("Review reopened. Clients can comment again.");
    expect(reopenedMessage(true, END)).toBe(
      "Review reopened and comments resumed. Clients can comment until Sat, Nov 14 · 3:30 PM.",
    );
    expect(reopenedMessage(true, null)).toBe(
      "Review reopened and comments resumed. Clients can comment again.",
    );
  });
});
